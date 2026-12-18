//! Payroll journal export: pure mapping of one run's payslips to a
//! double-entry journal with a fixed, documented chart of accounts.
//!
//! | code | account                   |
//! |------|---------------------------|
//! | 2100 | Statutory Payables        |
//! | 2110 | Net Pay Payable           |
//! | 5000 | Salaries & Wages Expense  |
//!
//! One processed run books: debit 5000 for the gross earnings, credit 2100 for
//! the employee deductions and credit 2110 for the net pay. Paying out the net
//! clears 2110; remitting deductions clears 2100.
//!
//! Every deduction component is booked to 2100 because the payroll ledger has
//! no component-to-account mapping: statutory items (PF, ESI, TDS, ...) and
//! non-statutory ones (loan repayments, advances) share the account, and the
//! component detail stays available in the payslip register. Employer
//! contributions are not recorded in the payroll ledger, so they are not part
//! of the journal.

use chrono::NaiveDate;
use rust_decimal::Decimal;

/// One fixed account of the export chart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Account {
    pub code: &'static str,
    pub name: &'static str,
}

pub const STATUTORY_PAYABLES: Account = Account {
    code: "2100",
    name: "Statutory Payables",
};
pub const NET_PAY_PAYABLE: Account = Account {
    code: "2110",
    name: "Net Pay Payable",
};
pub const SALARIES_EXPENSE: Account = Account {
    code: "5000",
    name: "Salaries & Wages Expense",
};

/// Why a run cannot be turned into a journal entry. The handler maps these to
/// API errors instead of exporting an unbalanced or mixed-currency document.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JournalError {
    /// gross - deductions != net in the stored payslips.
    Unbalanced,
    /// Payslips of the run use more than one currency.
    MixedCurrency,
    /// The payroll period is not a real calendar month.
    InvalidPeriod,
}

impl std::fmt::Display for JournalError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unbalanced => write!(f, "payslips do not balance: gross - deductions != net"),
            Self::MixedCurrency => write!(f, "the run mixes currencies"),
            Self::InvalidPeriod => write!(f, "invalid payroll period"),
        }
    }
}

impl std::error::Error for JournalError {}

/// The money fields of one payslip that the journal needs.
#[derive(Debug, Clone)]
pub struct PayslipTotals {
    pub gross: Decimal,
    pub deductions: Decimal,
    pub net: Decimal,
    pub currency: String,
}

/// One journal row. `debit` and `credit` are mutually exclusive.
#[derive(Debug, Clone, PartialEq)]
pub struct JournalLine {
    pub entry_date: NaiveDate,
    pub document_number: String,
    pub account: Account,
    pub description: String,
    pub debit: Decimal,
    pub credit: Decimal,
    pub currency: String,
    pub source: &'static str,
}

const SOURCE: &str = "payroll_run";

fn money(value: Decimal) -> Decimal {
    value.round_dp(2)
}

/// Last calendar day of the payroll month (the posting date of the entry).
pub fn month_end(year: i32, month: u32) -> Option<NaiveDate> {
    if !(1..=12).contains(&month) {
        return None;
    }
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    NaiveDate::from_ymd_opt(next_year, next_month, 1)?.pred_opt()
}

/// Document number of a run's journal entry: one run per payroll period.
pub fn document_number(year: i32, month: u32) -> String {
    format!("PAYROLL-{year}-{month:02}")
}

#[allow(clippy::too_many_arguments)]
fn line(
    entry_date: NaiveDate,
    document: &str,
    account: Account,
    description: String,
    debit: Decimal,
    credit: Decimal,
    currency: &str,
) -> JournalLine {
    JournalLine {
        entry_date,
        document_number: document.to_owned(),
        account,
        description,
        debit: money(debit),
        credit: money(credit),
        currency: currency.to_owned(),
        source: SOURCE,
    }
}

/// Journal rows for one run: one row per account with a non-zero balance.
///
/// Rows are aggregated from the payslips, and the entry is only produced when
/// the stored figures are internally consistent and single-currency.
pub fn run_journal(
    year: i32,
    month: u32,
    payslips: &[PayslipTotals],
) -> Result<Vec<JournalLine>, JournalError> {
    let entry_date = month_end(year, month).ok_or(JournalError::InvalidPeriod)?;
    let document = document_number(year, month);

    let mut gross = Decimal::ZERO;
    let mut deductions = Decimal::ZERO;
    let mut net = Decimal::ZERO;
    let mut currency: Option<String> = None;
    for slip in payslips {
        gross += slip.gross;
        deductions += slip.deductions;
        net += slip.net;
        let slip_currency = slip.currency.trim().to_uppercase();
        match &currency {
            Some(existing) if *existing != slip_currency => {
                return Err(JournalError::MixedCurrency);
            }
            Some(_) => {}
            None => currency = Some(slip_currency),
        }
    }
    let currency = currency.unwrap_or_else(|| "INR".into());
    if money(gross) != money(deductions + net) {
        return Err(JournalError::Unbalanced);
    }

    let period = format!("{year}-{month:02}");
    let mut lines = Vec::with_capacity(3);
    if gross.round_dp(2) != Decimal::ZERO {
        lines.push(line(
            entry_date,
            &document,
            SALARIES_EXPENSE,
            format!("Salaries and wages expense - payroll {period}"),
            gross,
            Decimal::ZERO,
            &currency,
        ));
    }
    if deductions.round_dp(2) != Decimal::ZERO {
        lines.push(line(
            entry_date,
            &document,
            STATUTORY_PAYABLES,
            format!("Statutory and payroll deductions payable - payroll {period}"),
            Decimal::ZERO,
            deductions,
            &currency,
        ));
    }
    if net.round_dp(2) != Decimal::ZERO {
        lines.push(line(
            entry_date,
            &document,
            NET_PAY_PAYABLE,
            format!("Net pay payable - payroll {period}"),
            Decimal::ZERO,
            net,
            &currency,
        ));
    }
    Ok(lines)
}

pub const CSV_HEADER: &str =
    "entry_date,document_number,account_code,account_name,description,debit,credit,currency,source";

fn csv_field(value: &str) -> String {
    if value.chars().any(|c| matches!(c, ',' | '"' | '\n' | '\r')) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}

fn amount(value: Decimal) -> String {
    format!("{:.2}", money(value))
}

/// Journal CSV with the fixed header, one row per journal line.
pub fn to_csv(lines: &[JournalLine]) -> String {
    let mut csv = String::from(CSV_HEADER);
    csv.push('\n');
    for line in lines {
        csv.push_str(&format!(
            "{},{},{},{},{},{},{},{},{}\n",
            line.entry_date,
            csv_field(&line.document_number),
            line.account.code,
            csv_field(line.account.name),
            csv_field(&line.description),
            amount(line.debit),
            amount(line.credit),
            csv_field(&line.currency),
            line.source,
        ));
    }
    csv
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slip(gross: &str, deductions: &str, net: &str) -> PayslipTotals {
        PayslipTotals {
            gross: gross.parse().unwrap(),
            deductions: deductions.parse().unwrap(),
            net: net.parse().unwrap(),
            currency: "INR".into(),
        }
    }

    fn dec(value: &str) -> Decimal {
        value.parse().unwrap()
    }

    #[test]
    fn a_processed_run_books_expense_deductions_and_net() {
        let lines = run_journal(
            2026,
            11,
            &[
                slip("5000.00", "600.00", "4400.00"),
                slip("2500.00", "300.00", "2200.00"),
            ],
        )
        .unwrap();
        assert_eq!(lines.len(), 3);
        assert_eq!(
            lines[0].entry_date,
            NaiveDate::from_ymd_opt(2026, 11, 30).unwrap()
        );
        assert_eq!(lines[0].document_number, "PAYROLL-2026-11");
        let expense = lines
            .iter()
            .find(|line| line.account == SALARIES_EXPENSE)
            .unwrap();
        assert_eq!(expense.debit, dec("7500.00"));
        let payables = lines
            .iter()
            .find(|line| line.account == STATUTORY_PAYABLES)
            .unwrap();
        assert_eq!(payables.credit, dec("900.00"));
        let net = lines
            .iter()
            .find(|line| line.account == NET_PAY_PAYABLE)
            .unwrap();
        assert_eq!(net.credit, dec("6600.00"));
        let debits: Decimal = lines.iter().map(|line| line.debit).sum();
        let credits: Decimal = lines.iter().map(|line| line.credit).sum();
        assert_eq!(debits, credits);
    }

    #[test]
    fn month_end_handles_leap_years_and_december() {
        assert_eq!(month_end(2024, 2), NaiveDate::from_ymd_opt(2024, 2, 29));
        assert_eq!(month_end(2026, 2), NaiveDate::from_ymd_opt(2026, 2, 28));
        assert_eq!(month_end(2026, 12), NaiveDate::from_ymd_opt(2026, 12, 31));
        assert_eq!(month_end(2026, 13), None);
    }

    #[test]
    fn inconsistent_payslips_are_refused() {
        assert_eq!(
            run_journal(2026, 11, &[slip("100.00", "70.00", "20.00")]),
            Err(JournalError::Unbalanced)
        );
    }

    #[test]
    fn mixed_currencies_are_refused() {
        let mut other = slip("100.00", "10.00", "90.00");
        other.currency = "USD".into();
        assert_eq!(
            run_journal(2026, 11, &[slip("100.00", "10.00", "90.00"), other]),
            Err(JournalError::MixedCurrency)
        );
    }

    #[test]
    fn zero_deductions_omit_the_payables_row() {
        let lines = run_journal(2026, 11, &[slip("1000.00", "0.00", "1000.00")]).unwrap();
        assert_eq!(lines.len(), 2);
        assert!(!lines.iter().any(|line| line.account == STATUTORY_PAYABLES));
    }

    #[test]
    fn empty_run_is_an_empty_journal() {
        let lines = run_journal(2026, 11, &[]).unwrap();
        assert!(lines.is_empty());
        assert_eq!(to_csv(&lines), format!("{CSV_HEADER}\n"));
    }

    #[test]
    fn csv_lists_the_fixed_header_and_rows() {
        let lines = run_journal(2026, 11, &[slip("5000.00", "600.00", "4400.00")]).unwrap();
        let csv = to_csv(&lines);
        let rows: Vec<&str> = csv.lines().collect();
        assert_eq!(rows[0], CSV_HEADER);
        assert_eq!(rows.len(), 4);
        assert_eq!(
            rows[1],
            "2026-11-30,PAYROLL-2026-11,5000,Salaries & Wages Expense,Salaries and wages expense - payroll 2026-11,5000.00,0.00,INR,payroll_run"
        );
        assert!(rows[2].contains(",2100,Statutory Payables,"));
        assert!(rows[2].ends_with(",0.00,600.00,INR,payroll_run"));
        assert!(rows[3].contains(",2110,Net Pay Payable,"));
        assert!(rows[3].ends_with(",0.00,4400.00,INR,payroll_run"));
    }
}
