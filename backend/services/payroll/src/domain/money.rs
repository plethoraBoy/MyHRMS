use std::ops::{Add, Sub};

use rust_decimal::Decimal;
use serde::Serialize;

/// Monetary value: a NUMERIC with exactly 2 decimal places.
/// Never a float - payroll rounding must be deterministic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
pub struct Money(Decimal);

impl Money {
    pub fn zero() -> Self {
        Self(Decimal::ZERO)
    }

    pub fn from_decimal(value: Decimal) -> Self {
        Self(value.round_dp(2))
    }

    /// Compile-time constructor for statutory rule constants. Unlike
    /// [`Money::from_decimal`] it does not round, so callers must pass a value
    /// with at most two decimal places; runtime input uses `from_decimal`.
    pub const fn from_const(value: Decimal) -> Self {
        Self(value)
    }

    pub fn decimal(self) -> Decimal {
        self.0
    }

    /// Percentage of this amount, rounded to cents.
    pub fn percent_of(self, percent: Decimal) -> Self {
        Self((self.0 * percent / Decimal::ONE_HUNDRED).round_dp(2))
    }
}

impl Add for Money {
    type Output = Money;
    fn add(self, rhs: Money) -> Money {
        Money::from_decimal(self.0 + rhs.0)
    }
}

impl Sub for Money {
    type Output = Money;
    fn sub(self, rhs: Money) -> Money {
        Money::from_decimal(self.0 - rhs.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn money(cents: i64) -> Money {
        Money::from_decimal(Decimal::new(cents, 2))
    }

    #[test]
    fn adds_and_subtracts_exactly() {
        assert_eq!(money(1050) + money(225), money(1275));
        assert_eq!(money(1000) - money(333), money(667));
    }

    #[test]
    fn percent_rounds_to_cents_deterministically() {
        // 3333.33 * 12.5% = 416.66625 -> 416.67
        let base = Money::from_decimal(Decimal::new(333333, 2));
        let hra = base.percent_of(Decimal::new(125, 1));
        assert_eq!(hra.decimal(), Decimal::new(41667, 2));
        assert_eq!(hra, hra);
    }

    #[test]
    fn never_carries_more_than_two_decimals() {
        let value = Money::from_decimal(Decimal::new(1234567, 4));
        assert_eq!(value.decimal(), Decimal::new(12346, 2));
    }
}
