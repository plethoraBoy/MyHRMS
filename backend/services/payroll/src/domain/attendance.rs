//! Attendance-to-payroll rules (pure).
//!
//! The attendance service owns the raw records and reports per-month totals
//! (`present_days`, `half_days`, `absent_days`, `overtime_minutes`). Payroll
//! reads those totals for a run's period and turns them into money:
//!
//! * **Loss of pay (LOP)** — every explicitly absent day deducts one daily
//!   basic wage; a half day deducts half a daily wage. Only recorded
//!   `absent`/`half_day` rows count, so weekends, holidays and employees
//!   without attendance data are never penalised.
//! * **Overtime pay** — overtime minutes are priced at twice the basic hourly
//!   rate, where the hourly rate assumes an 8-hour working day. This matches
//!   the attendance page's overtime figure (minutes worked beyond the
//!   scheduled shift).
//!
//! The rules are deliberately simple and deterministic: the daily rate uses
//! the actual number of calendar days in the run month. They are pure so the
//! money outcomes are unit-tested without a database.

use rust_decimal::Decimal;
use uuid::Uuid;

use super::entities::{ComponentKind, PayLine, PayslipCalculation};
use super::money::Money;

/// Attendance totals for one employee over a payroll period.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AttendanceTotal {
    pub present_days: i64,
    pub half_days: i64,
    pub absent_days: i64,
    pub overtime_minutes: i64,
    pub worked_minutes: i64,
}

/// An employee's attendance totals inside a payroll period.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmployeeAttendance {
    pub employee_id: Uuid,
    pub total: AttendanceTotal,
}

/// Standard paid hours per working day used to derive the overtime rate.
const STANDARD_HOURS_PER_DAY: i64 = 8;
/// Overtime premium multiplier (2x the basic hourly rate).
const OVERTIME_MULTIPLIER: i64 = 2;
/// Minutes in one hour.
const MINUTES_PER_HOUR: i64 = 60;

fn format_days(days: Decimal) -> String {
    // `normalize` renders 1.5 as "1.5" and 2.0 as "2" instead of "2.0".
    days.normalize().to_string()
}

fn format_duration(minutes: i64) -> String {
    let hours = minutes / MINUTES_PER_HOUR;
    let rest = minutes % MINUTES_PER_HOUR;
    match (hours, rest) {
        (0, m) => format!("{m}m"),
        (h, 0) => format!("{h}h"),
        (h, m) => format!("{h}h {m}m"),
    }
}

/// Applies attendance-derived earnings/deductions to a calculated payslip.
///
/// `calendar_days` is the number of days in the run month and `basic` is the
/// employee's effective basic salary for that period. The returned slip's
/// totals are recomputed from its lines so the stored gross/deductions/net can
/// never drift from the itemised lines.
pub fn apply_attendance(
    mut slip: PayslipCalculation,
    basic: Money,
    attendance: &AttendanceTotal,
    calendar_days: u32,
) -> PayslipCalculation {
    let days = Decimal::from(calendar_days.max(1));
    let basic_decimal = basic.decimal();

    // Loss of pay: one daily basic per absent day, half for a half day.
    let lop_days = Decimal::from(attendance.absent_days)
        + Decimal::from(attendance.half_days) / Decimal::from(2);
    if lop_days > Decimal::ZERO && basic_decimal > Decimal::ZERO {
        let amount = Money::from_decimal(basic_decimal * lop_days / days);
        if amount.decimal() > Decimal::ZERO {
            slip.lines.push(PayLine {
                component_code: "LOP".to_string(),
                component_name: format!(
                    "Loss of Pay · {} day(s) absent/half-day",
                    format_days(lop_days)
                ),
                kind: ComponentKind::Deduction,
                amount,
            });
        }
    }

    // Overtime: basic / (calendar days * 8 hours) per hour, at 2x premium.
    if attendance.overtime_minutes > 0 && basic_decimal > Decimal::ZERO {
        let denominator =
            days * Decimal::from(STANDARD_HOURS_PER_DAY) * Decimal::from(MINUTES_PER_HOUR);
        let amount = Money::from_decimal(
            basic_decimal
                * Decimal::from(attendance.overtime_minutes)
                * Decimal::from(OVERTIME_MULTIPLIER)
                / denominator,
        );
        if amount.decimal() > Decimal::ZERO {
            slip.lines.push(PayLine {
                component_code: "OVERTIME".to_string(),
                component_name: format!(
                    "Overtime Pay · {}",
                    format_duration(attendance.overtime_minutes)
                ),
                kind: ComponentKind::Earning,
                amount,
            });
        }
    }

    let mut gross = Money::zero();
    let mut deductions = Money::zero();
    for line in &slip.lines {
        match line.kind {
            ComponentKind::Earning => gross = gross + line.amount,
            ComponentKind::Deduction => deductions = deductions + line.amount,
        }
    }
    slip.gross = gross;
    slip.deductions = deductions;
    slip.net = gross - deductions;
    slip
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::{CalcType, ComponentKind, SalaryComponent, calculate_payslip};
    use rust_decimal::Decimal;

    fn money(units: i64) -> Money {
        Money::from_decimal(Decimal::new(units * 100, 2))
    }

    fn basic_component() -> SalaryComponent {
        SalaryComponent {
            id: Uuid::new_v4(),
            code: "BASIC".into(),
            name: "Basic".into(),
            kind: ComponentKind::Earning,
            calc_type: CalcType::PercentOfBasic,
            amount: None,
            percent: Some(Decimal::new(100, 0)),
        }
    }

    fn slip_with_basic(basic: Money) -> PayslipCalculation {
        let salary = crate::domain::SalarySnapshot {
            employee_id: Uuid::new_v4(),
            basic_amount: basic,
            currency: "INR".into(),
        };
        calculate_payslip(&[basic_component()], &salary).unwrap()
    }

    #[test]
    fn no_attendance_leaves_slip_unchanged() {
        let basic = money(30_000);
        let slip = slip_with_basic(basic);
        let original = slip.clone();
        let adjusted = apply_attendance(slip, basic, &AttendanceTotal::default(), 30);
        assert_eq!(adjusted.gross, original.gross);
        assert_eq!(adjusted.deductions, original.deductions);
        assert_eq!(adjusted.net, original.net);
        assert_eq!(adjusted.lines.len(), 1);
    }

    #[test]
    fn absent_days_create_loss_of_pay_deduction() {
        let basic = money(30_000); // daily = 1000 for a 30-day month
        let slip = slip_with_basic(basic);
        let attendance = AttendanceTotal {
            absent_days: 2,
            ..Default::default()
        };
        let adjusted = apply_attendance(slip, basic, &attendance, 30);
        let lop = adjusted
            .lines
            .iter()
            .find(|line| line.component_code == "LOP")
            .expect("LOP line");
        assert_eq!(lop.kind, ComponentKind::Deduction);
        assert_eq!(lop.amount, money(2_000));
        // Basic earning 30000 - LOP 2000.
        assert_eq!(adjusted.gross, money(30_000));
        assert_eq!(adjusted.deductions, money(2_000));
        assert_eq!(adjusted.net, money(28_000));
    }

    #[test]
    fn half_day_deducts_half_daily_wage() {
        let basic = money(30_000);
        let slip = slip_with_basic(basic);
        let attendance = AttendanceTotal {
            half_days: 2, // two half days == one full day
            ..Default::default()
        };
        let adjusted = apply_attendance(slip, basic, &attendance, 30);
        let lop = adjusted
            .lines
            .iter()
            .find(|line| line.component_code == "LOP")
            .unwrap();
        assert_eq!(lop.amount, money(1_000));
    }

    #[test]
    fn overtime_is_paid_at_double_hourly_rate() {
        // 30000 / (30 days * 8h) = 125/h; 120 minutes = 2h; 2x => 500.
        let basic = money(30_000);
        let slip = slip_with_basic(basic);
        let attendance = AttendanceTotal {
            overtime_minutes: 120,
            ..Default::default()
        };
        let adjusted = apply_attendance(slip, basic, &attendance, 30);
        let ot = adjusted
            .lines
            .iter()
            .find(|line| line.component_code == "OVERTIME")
            .expect("OT line");
        assert_eq!(ot.kind, ComponentKind::Earning);
        assert_eq!(ot.amount, money(500));
        assert_eq!(adjusted.gross, money(30_500));
        assert_eq!(adjusted.net, money(30_500));
        assert!(ot.component_name.contains("2h"));
    }

    #[test]
    fn lop_and_overtime_apply_together_and_totals_recompute() {
        let basic = money(60_000); // daily 2000, hourly 250
        let slip = slip_with_basic(basic);
        let attendance = AttendanceTotal {
            absent_days: 1,       // -2000
            overtime_minutes: 60, // 1h * 250 * 2 = 500
            ..Default::default()
        };
        let adjusted = apply_attendance(slip, basic, &attendance, 30);
        assert_eq!(adjusted.lines.len(), 3);
        assert_eq!(adjusted.gross, money(60_500)); // basic 60000 + OT 500
        assert_eq!(adjusted.deductions, money(2_000));
        assert_eq!(adjusted.net, money(58_500));
    }
}
