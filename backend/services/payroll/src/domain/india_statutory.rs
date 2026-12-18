//! India statutory payroll preview.
//!
//! Pure, versioned calculation rules for a *preview* of the statutory
//! deductions and employer contributions on one monthly salary. Every rule is
//! a plain function over [`Money`] fed by explicit constants, so each component
//! is independently testable and the whole rule set carries a
//! [`RULES_VERSION`].
//!
//! # This is not compliance
//!
//! The output is an estimate for preview only. It is **not** a statutory
//! filing: not an EPF/ESI challan, not a professional-tax return and not a
//! Form 24Q TDS statement - see [`DISCLAIMER`]. Real liability depends on the
//! establishment's registration and coverage, the employee's state, tax
//! declarations, investment proofs, perquisites and the Income-tax Act as it
//! applies to that employee. Every consumer must show the disclaimer with the
//! numbers and must never present them as statutory compliance.
//!
//! # Rules implemented
//!
//! | Component | Rule |
//! |---|---|
//! | EPF | employee 12% of basic capped at the wage ceiling; employer 12%, of which EPS 8.33% (pension) and the rest EPF |
//! | ESI | employee 0.75% / employer 3.25% of gross while gross is at or below the threshold |
//! | Professional tax | placeholder state-agnostic monthly slab (state subject) |
//! | TDS | simplified new-regime estimate on annualised taxable income |
//!
//! Money is always [`rust_decimal::Decimal`] underneath - never a float.

use rust_decimal::Decimal;
use serde::Serialize;

use super::money::Money;

/// Version tag for the whole rule set. Bump it whenever any constant below
/// changes, so a stored preview can be traced to the rules that produced it.
pub const RULES_VERSION: &str = "india-2026.1";

/// The one string every consumer must show alongside a preview.
pub const DISCLAIMER: &str = "Estimate for preview only - not a statutory filing (EPF/ESI/PT/TDS) \
and not tax or legal advice. Computed from simplified, versioned rules; verify with a \
qualified professional before paying or filing.";

// ---------------------------------------------------------------------------
// Rule constants
// ---------------------------------------------------------------------------

/// `Money` from whole rupees, keeping the two-decimal cents scale used by the
/// `NUMERIC(14,2)` payroll columns.
const fn rupees(whole: u32) -> Money {
    Money::from_const(Decimal::from_parts(whole * 100, 0, 0, false, 2))
}

/// Percent from hundredths of a percent: `percent(1200)` is 12.00%.
const fn percent(hundredths: u32) -> Decimal {
    Decimal::from_parts(hundredths, 0, 0, false, 2)
}

// EPF ----------------------------------------------------------------------

/// EPF employee contribution, percent of the wage base.
pub const EPF_EMPLOYEE_PERCENT: Decimal = percent(1200);
/// EPF employer contribution (EPF + EPS), percent of the wage base.
pub const EPF_EMPLOYER_PERCENT: Decimal = percent(1200);
/// Employees' Pension Scheme (EPS) share of the employer contribution.
pub const EPS_PERCENT: Decimal = percent(833);
/// Monthly wage ceiling for EPF/EPS contributions.
pub const EPF_WAGE_CEILING: Money = rupees(15_000);

// ESI ----------------------------------------------------------------------

/// ESI employee contribution, percent of gross.
pub const ESI_EMPLOYEE_PERCENT: Decimal = percent(75);
/// ESI employer contribution, percent of gross.
pub const ESI_EMPLOYER_PERCENT: Decimal = percent(325);
/// ESI coverage stops above this monthly gross.
pub const ESI_GROSS_THRESHOLD: Money = rupees(21_000);

// Professional tax ---------------------------------------------------------

/// One monthly professional-tax slab.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProfessionalTaxSlab {
    /// Highest monthly gross the slab covers (inclusive); `None` = no bound.
    pub up_to: Option<Money>,
    /// Monthly tax for the slab.
    pub tax: Money,
}

/// Placeholder, state-agnostic professional-tax slabs. Professional tax is a
/// state subject with its own schedules, exemptions and annual caps; this is a
/// deliberately simple stand-in, not any state's actual schedule, and can be
/// replaced through [`StatutoryConfig`].
pub const PROFESSIONAL_TAX_SLABS: &[ProfessionalTaxSlab] = &[
    ProfessionalTaxSlab {
        up_to: Some(rupees(15_000)),
        tax: rupees(0),
    },
    ProfessionalTaxSlab {
        up_to: Some(rupees(20_000)),
        tax: rupees(150),
    },
    ProfessionalTaxSlab {
        up_to: None,
        tax: rupees(200),
    },
];

// TDS ----------------------------------------------------------------------

/// One annual income-tax slab.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TaxSlab {
    /// Highest annual taxable income the slab covers (inclusive); `None` = no
    /// bound.
    pub up_to: Option<Money>,
    /// Rate applied to the income inside the slab.
    pub rate_percent: Decimal,
}

/// Standard deduction from annualised gross salary (new regime).
pub const TDS_STANDARD_DEDUCTION: Money = rupees(75_000);
/// Section 87A rebate is available up to this annual taxable income.
pub const TDS_REBATE_INCOME_LIMIT: Money = rupees(1_200_000);
/// Maximum section 87A rebate.
pub const TDS_REBATE_MAX: Money = rupees(60_000);
/// Health and education cess on income tax.
pub const TDS_CESS_PERCENT: Decimal = percent(400);

/// New-regime income-tax slabs on annual taxable income.
pub const TDS_SLABS: &[TaxSlab] = &[
    TaxSlab {
        up_to: Some(rupees(400_000)),
        rate_percent: percent(0),
    },
    TaxSlab {
        up_to: Some(rupees(800_000)),
        rate_percent: percent(500),
    },
    TaxSlab {
        up_to: Some(rupees(1_200_000)),
        rate_percent: percent(1000),
    },
    TaxSlab {
        up_to: Some(rupees(1_600_000)),
        rate_percent: percent(1500),
    },
    TaxSlab {
        up_to: Some(rupees(2_000_000)),
        rate_percent: percent(2000),
    },
    TaxSlab {
        up_to: Some(rupees(2_400_000)),
        rate_percent: percent(2500),
    },
    TaxSlab {
        up_to: None,
        rate_percent: percent(3000),
    },
];

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/// Income-tax estimate configuration (annual amounts).
#[derive(Debug, Clone, PartialEq)]
pub struct TdsConfig {
    pub standard_deduction: Money,
    pub rebate_income_limit: Money,
    pub rebate_max: Money,
    pub cess_percent: Decimal,
    pub slabs: Vec<TaxSlab>,
}

impl Default for TdsConfig {
    fn default() -> Self {
        Self {
            standard_deduction: TDS_STANDARD_DEDUCTION,
            rebate_income_limit: TDS_REBATE_INCOME_LIMIT,
            rebate_max: TDS_REBATE_MAX,
            cess_percent: TDS_CESS_PERCENT,
            slabs: TDS_SLABS.to_vec(),
        }
    }
}

/// All knobs a tenant may override. [`Default`] is exactly the constants above.
#[derive(Debug, Clone, PartialEq)]
pub struct StatutoryConfig {
    pub epf_wage_ceiling: Money,
    pub epf_employee_percent: Decimal,
    pub epf_employer_percent: Decimal,
    pub eps_percent: Decimal,
    pub esi_gross_threshold: Money,
    pub esi_employee_percent: Decimal,
    pub esi_employer_percent: Decimal,
    pub professional_tax_slabs: Vec<ProfessionalTaxSlab>,
    pub tds: TdsConfig,
}

impl Default for StatutoryConfig {
    fn default() -> Self {
        Self {
            epf_wage_ceiling: EPF_WAGE_CEILING,
            epf_employee_percent: EPF_EMPLOYEE_PERCENT,
            epf_employer_percent: EPF_EMPLOYER_PERCENT,
            eps_percent: EPS_PERCENT,
            esi_gross_threshold: ESI_GROSS_THRESHOLD,
            esi_employee_percent: ESI_EMPLOYEE_PERCENT,
            esi_employer_percent: ESI_EMPLOYER_PERCENT,
            professional_tax_slabs: PROFESSIONAL_TAX_SLABS.to_vec(),
            tds: TdsConfig::default(),
        }
    }
}

/// Only accept a non-negative amount; a bad row is ignored, never applied.
fn set_amount(target: &mut Money, value: Decimal) {
    if value >= Decimal::ZERO {
        *target = Money::from_decimal(value);
    }
}

/// Only accept a percentage in 0..=100; a bad row is ignored, never applied.
fn set_percent(target: &mut Decimal, value: Decimal) {
    if (Decimal::ZERO..=Decimal::ONE_HUNDRED).contains(&value) {
        *target = value;
    }
}

impl StatutoryConfig {
    /// Applies tenant overrides from `payroll.statutory_settings` rows as
    /// `(key, value)` pairs. Only the documented keys are read; unknown keys
    /// are ignored, and a value outside its valid range is ignored too, so a
    /// stale or hand-edited settings row can never corrupt a preview.
    ///
    /// Recognised keys: `epf_wage_ceiling`, `epf_employee_percent`,
    /// `epf_employer_percent`, `eps_percent`, `esi_gross_threshold`,
    /// `esi_employee_percent`, `esi_employer_percent`,
    /// `tds_standard_deduction`, `tds_rebate_income_limit`, `tds_rebate_max`,
    /// `tds_cess_percent`.
    pub fn apply_overrides(&mut self, overrides: &[(String, Decimal)]) {
        for (key, value) in overrides {
            let value = *value;
            match key.as_str() {
                "epf_wage_ceiling" => set_amount(&mut self.epf_wage_ceiling, value),
                "epf_employee_percent" => set_percent(&mut self.epf_employee_percent, value),
                "epf_employer_percent" => set_percent(&mut self.epf_employer_percent, value),
                "eps_percent" => set_percent(&mut self.eps_percent, value),
                "esi_gross_threshold" => set_amount(&mut self.esi_gross_threshold, value),
                "esi_employee_percent" => set_percent(&mut self.esi_employee_percent, value),
                "esi_employer_percent" => set_percent(&mut self.esi_employer_percent, value),
                "tds_standard_deduction" => set_amount(&mut self.tds.standard_deduction, value),
                "tds_rebate_income_limit" => set_amount(&mut self.tds.rebate_income_limit, value),
                "tds_rebate_max" => set_amount(&mut self.tds.rebate_max, value),
                "tds_cess_percent" => set_percent(&mut self.tds.cess_percent, value),
                _ => {}
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Input / output
// ---------------------------------------------------------------------------

/// Monthly input to a preview.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StatutoryInput {
    /// Monthly gross salary.
    pub gross: Money,
    /// Monthly basic wage used for EPF. When omitted the full gross is used,
    /// which over-estimates EPF rather than under-estimating it.
    pub basic: Option<Money>,
}

impl StatutoryInput {
    pub fn gross_wage(&self) -> Money {
        zero_floor(self.gross)
    }

    pub fn basic_wage(&self) -> Money {
        zero_floor(self.basic.unwrap_or(self.gross))
    }
}

/// EPF/EPS split for the month.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EpfContribution {
    /// Basic wage after the EPF wage ceiling.
    pub wage_base: Money,
    /// Employee share.
    pub employee: Money,
    /// Employer share (EPF + EPS).
    pub employer: Money,
    /// EPS (pension) part of the employer share.
    pub pension: Money,
    /// EPF part of the employer share (`employer - pension`).
    pub provident_fund: Money,
}

/// ESI for the month.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EsiContribution {
    /// True when monthly gross is positive and at or below the threshold.
    pub applicable: bool,
    pub employee: Money,
    pub employer: Money,
}

/// Simplified TDS estimate for the month.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TdsEstimate {
    /// Estimated monthly withholding: annual liability / 12.
    pub monthly: Money,
    /// Monthly gross annualised (x12).
    pub annual_gross: Money,
    /// Annual gross minus the standard deduction.
    pub annual_taxable_income: Money,
    /// Slab tax after the 87A rebate and marginal relief, before cess.
    pub annual_tax: Money,
    /// Health and education cess on `annual_tax`.
    pub annual_cess: Money,
}

/// Typed preview breakdown. Always carries the rules version and the
/// preview-only disclaimer.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StatutoryBreakdown {
    pub rules_version: &'static str,
    pub gross: Money,
    pub basic: Money,
    pub epf: EpfContribution,
    pub esi: EsiContribution,
    pub professional_tax: Money,
    pub tds: TdsEstimate,
    /// Employee-side total: EPF + ESI + professional tax + TDS.
    pub employee_deductions: Money,
    /// Employer-side total: EPF + ESI.
    pub employer_contributions: Money,
    /// `gross - employee_deductions` (the employer share does not reduce
    /// take-home pay).
    pub net_pay_preview: Money,
    /// Always [`DISCLAIMER`]: this is a preview, never a filing.
    pub disclaimer: &'static str,
}

// ---------------------------------------------------------------------------
// Calculations
// ---------------------------------------------------------------------------

fn zero_floor(value: Money) -> Money {
    if value.decimal() < Decimal::ZERO {
        Money::zero()
    } else {
        value
    }
}

fn min_money(a: Money, b: Money) -> Money {
    if a.decimal() <= b.decimal() { a } else { b }
}

/// EPF: both sides are a percentage of basic capped at the wage ceiling. The
/// employer share is split into EPS (pension) and the remaining EPF.
pub fn epf(basic: Money, config: &StatutoryConfig) -> EpfContribution {
    let wage_base = min_money(zero_floor(basic), config.epf_wage_ceiling);
    let employee = wage_base.percent_of(config.epf_employee_percent);
    let employer = wage_base.percent_of(config.epf_employer_percent);
    // Never let a misconfigured EPS rate exceed the employer share.
    let pension = min_money(wage_base.percent_of(config.eps_percent), employer);
    EpfContribution {
        wage_base,
        employee,
        employer,
        pension,
        provident_fund: employer - pension,
    }
}

/// ESI: applies while gross is positive and at or below the threshold, on the
/// whole gross.
pub fn esi(gross: Money, config: &StatutoryConfig) -> EsiContribution {
    let gross = zero_floor(gross);
    if gross.decimal() == Decimal::ZERO || gross.decimal() > config.esi_gross_threshold.decimal() {
        return EsiContribution {
            applicable: false,
            employee: Money::zero(),
            employer: Money::zero(),
        };
    }
    EsiContribution {
        applicable: true,
        employee: gross.percent_of(config.esi_employee_percent),
        employer: gross.percent_of(config.esi_employer_percent),
    }
}

/// Professional tax: the first slab whose upper bound covers gross. An
/// unconfigured (empty) slab list means no tax.
pub fn professional_tax(gross: Money, config: &StatutoryConfig) -> Money {
    let gross = zero_floor(gross);
    config
        .professional_tax_slabs
        .iter()
        .find(|slab| {
            slab.up_to
                .is_none_or(|up_to| gross.decimal() <= up_to.decimal())
        })
        .map(|slab| slab.tax)
        .unwrap_or_else(Money::zero)
}

/// Progressive slab tax on an annual amount.
fn slab_tax(income: Money, slabs: &[TaxSlab]) -> Money {
    let mut tax = Money::zero();
    let mut lower = Money::zero();
    for slab in slabs {
        let upper = slab.up_to.unwrap_or(income);
        let slice_top = min_money(income, upper);
        if slice_top.decimal() > lower.decimal() {
            let slice = slice_top - lower;
            tax = tax + slice.percent_of(slab.rate_percent);
        }
        match slab.up_to {
            Some(bound) => lower = bound,
            None => break,
        }
    }
    tax
}

/// Annual tax after the 87A rebate and marginal relief, plus cess.
///
/// Marginal relief: just above the rebate limit the tax is capped at the
/// income exceeding the limit, so crossing the limit cannot cost more than
/// the extra income. Surcharge is not modelled.
fn tds_on_taxable(taxable: Money, config: &TdsConfig) -> (Money, Money) {
    let slab = slab_tax(taxable, &config.slabs);
    let tax = if taxable.decimal() <= config.rebate_income_limit.decimal() {
        zero_floor(slab - config.rebate_max)
    } else {
        min_money(slab, taxable - config.rebate_income_limit)
    };
    (tax, tax.percent_of(config.cess_percent))
}

/// Simplified TDS estimate: annualise gross, subtract the standard deduction,
/// apply the new-regime slabs, rebate, marginal relief and cess, then spread
/// over twelve months. This is an estimate for a preview, not a tax return.
pub fn estimate_tds(gross: Money, config: &TdsConfig) -> TdsEstimate {
    let gross = zero_floor(gross);
    let annual_gross = Money::from_decimal(gross.decimal() * Decimal::new(12, 0));
    let annual_taxable_income = zero_floor(annual_gross - config.standard_deduction);
    let (annual_tax, annual_cess) = tds_on_taxable(annual_taxable_income, config);
    let monthly =
        Money::from_decimal((annual_tax.decimal() + annual_cess.decimal()) / Decimal::new(12, 0));
    TdsEstimate {
        monthly,
        annual_gross,
        annual_taxable_income,
        annual_tax,
        annual_cess,
    }
}

/// Computes the full preview breakdown for one month.
pub fn preview(input: StatutoryInput, config: &StatutoryConfig) -> StatutoryBreakdown {
    let gross = input.gross_wage();
    let basic = input.basic_wage();
    let epf = epf(basic, config);
    let esi = esi(gross, config);
    let professional_tax = professional_tax(gross, config);
    let tds = estimate_tds(gross, &config.tds);
    let employee_deductions = epf.employee + esi.employee + professional_tax + tds.monthly;
    let employer_contributions = epf.employer + esi.employer;
    StatutoryBreakdown {
        rules_version: RULES_VERSION,
        gross,
        basic,
        epf,
        esi,
        professional_tax,
        tds,
        employee_deductions,
        employer_contributions,
        net_pay_preview: gross - employee_deductions,
        disclaimer: DISCLAIMER,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn money(units: i64) -> Money {
        Money::from_decimal(Decimal::new(units * 100, 2))
    }

    fn paise(cents: i64) -> Money {
        Money::from_decimal(Decimal::new(cents, 2))
    }

    fn input(gross: i64, basic: Option<i64>) -> StatutoryInput {
        StatutoryInput {
            gross: money(gross),
            basic: basic.map(money),
        }
    }

    #[test]
    fn rules_are_versioned_and_labelled_as_preview() {
        assert_eq!(RULES_VERSION, "india-2026.1");
        let out = preview(input(50_000, Some(20_000)), &StatutoryConfig::default());
        assert_eq!(out.rules_version, RULES_VERSION);
        assert_eq!(out.disclaimer, DISCLAIMER);
        assert!(out.disclaimer.contains("not a statutory filing"));
    }

    #[test]
    fn epf_is_capped_at_the_wage_ceiling() {
        let config = StatutoryConfig::default();
        // Below the ceiling: full basic is the wage base.
        let below = epf(money(10_000), &config);
        assert_eq!(below.wage_base, money(10_000));
        assert_eq!(below.employee, money(1_200)); // 12%
        assert_eq!(below.employer, money(1_200)); // 12%
        assert_eq!(below.pension, money(833)); // 8.33%
        assert_eq!(below.provident_fund, money(367)); // remainder

        // Exactly at the ceiling: still the full 15,000.
        assert_eq!(epf(money(15_000), &config).wage_base, money(15_000));
        // One rupee above: capped.
        let at_ceiling = epf(money(15_001), &config);
        assert_eq!(at_ceiling.wage_base, money(15_000));
        assert_eq!(at_ceiling.employee, money(1_800));
        // Far above: still capped.
        assert_eq!(epf(money(90_000), &config).wage_base, money(15_000));
    }

    #[test]
    fn epf_ceiling_is_configurable() {
        let config = StatutoryConfig {
            epf_wage_ceiling: money(20_000),
            ..StatutoryConfig::default()
        };
        let out = epf(money(25_000), &config);
        assert_eq!(out.wage_base, money(20_000));
        assert_eq!(out.employee, money(2_400));
    }

    #[test]
    fn zero_basic_means_zero_epf_but_gross_rules_still_apply() {
        let config = StatutoryConfig::default();
        let out = preview(input(50_000, Some(0)), &config);
        assert_eq!(out.basic, Money::zero());
        assert_eq!(out.epf.wage_base, Money::zero());
        assert_eq!(out.epf.employee, Money::zero());
        assert_eq!(out.epf.employer, Money::zero());
        assert_eq!(out.epf.pension, Money::zero());
        // Gross-based components are identical to a preview without a basic:
        // only EPF depends on basic.
        let same_gross = preview(input(50_000, None), &config);
        assert_eq!(out.esi, same_gross.esi);
        assert_eq!(out.professional_tax, same_gross.professional_tax);
        assert_eq!(out.tds, same_gross.tds);
    }

    #[test]
    fn omitted_basic_uses_gross_then_applies_the_ceiling() {
        let out = preview(input(50_000, None), &StatutoryConfig::default());
        assert_eq!(out.basic, money(50_000));
        assert_eq!(out.epf.wage_base, money(15_000));
        let small = preview(input(8_000, None), &StatutoryConfig::default());
        assert_eq!(small.basic, money(8_000));
        assert_eq!(small.epf.wage_base, money(8_000));
    }

    #[test]
    fn esi_applies_at_the_threshold_and_stops_above_it() {
        let config = StatutoryConfig::default();
        // Exactly at the threshold: covered.
        let at = esi(money(21_000), &config);
        assert!(at.applicable);
        assert_eq!(at.employee, paise(15_750)); // 0.75% of 21,000 = 157.50
        assert_eq!(at.employer, paise(68_250)); // 3.25% of 21,000 = 682.50

        // One paisa above: outside coverage.
        let above = esi(paise(2_100_001), &config);
        assert!(!above.applicable);
        assert_eq!(above.employee, Money::zero());
        assert_eq!(above.employer, Money::zero());

        // Ordinary wage.
        let low = esi(money(10_000), &config);
        assert!(low.applicable);
        assert_eq!(low.employee, money(75));
        assert_eq!(low.employer, money(325));

        // Zero wage is not an ESI month.
        assert!(!esi(Money::zero(), &config).applicable);
    }

    #[test]
    fn professional_tax_slab_boundaries() {
        let config = StatutoryConfig::default();
        assert_eq!(professional_tax(money(100), &config), Money::zero());
        assert_eq!(professional_tax(money(15_000), &config), Money::zero());
        assert_eq!(professional_tax(paise(1_500_001), &config), money(150));
        assert_eq!(professional_tax(money(20_000), &config), money(150));
        assert_eq!(professional_tax(paise(2_000_001), &config), money(200));
        assert_eq!(professional_tax(money(1_000_000), &config), money(200));
    }

    #[test]
    fn professional_tax_slabs_are_configurable() {
        let config = StatutoryConfig {
            professional_tax_slabs: vec![ProfessionalTaxSlab {
                up_to: None,
                tax: money(300),
            }],
            ..StatutoryConfig::default()
        };
        assert_eq!(professional_tax(money(5_000), &config), money(300));
    }

    #[test]
    fn tds_slab_boundaries() {
        // Cumulative slab tax at each boundary.
        assert_eq!(slab_tax(money(400_000), TDS_SLABS), Money::zero());
        assert_eq!(slab_tax(money(800_000), TDS_SLABS), money(20_000));
        assert_eq!(slab_tax(money(1_200_000), TDS_SLABS), money(60_000));
        assert_eq!(slab_tax(money(1_600_000), TDS_SLABS), money(120_000));
        assert_eq!(slab_tax(money(2_400_000), TDS_SLABS), money(300_000));
        assert_eq!(slab_tax(money(2_500_000), TDS_SLABS), money(330_000));
        // Nothing below the exempt slab.
        assert_eq!(slab_tax(money(250_000), TDS_SLABS), Money::zero());
    }

    #[test]
    fn tds_rebate_and_marginal_relief() {
        let config = TdsConfig::default();
        // At the rebate limit the 87A rebate zeroes the tax.
        assert_eq!(
            tds_on_taxable(money(1_200_000), &config),
            (Money::zero(), Money::zero())
        );
        // One rupee above: marginal relief caps tax at the excess income.
        assert_eq!(
            tds_on_taxable(money(1_200_001), &config),
            (money(1), paise(4))
        );
        // Comfortably above: normal slab tax plus 4% cess.
        assert_eq!(
            tds_on_taxable(money(1_300_000), &config),
            (money(75_000), money(3_000))
        );
        assert_eq!(
            tds_on_taxable(money(1_250_000), &config),
            (money(50_000), money(2_000))
        );
        // Far above the relief window the slab tax applies unchanged.
        assert_eq!(
            tds_on_taxable(money(2_400_000), &config),
            (money(300_000), money(12_000))
        );
    }

    #[test]
    fn tds_estimate_annualises_and_spreads_over_twelve_months() {
        let config = TdsConfig::default();
        // Annual taxable 11,25,000 -> rebate -> zero withholding.
        let low = estimate_tds(money(100_000), &config);
        assert_eq!(low.annual_gross, money(1_200_000));
        assert_eq!(low.annual_taxable_income, money(1_125_000));
        assert_eq!(low.monthly, Money::zero());

        // Annual taxable 23,25,000: tax 2,81,250 + cess 11,250 -> 24,375/month.
        let high = estimate_tds(money(200_000), &config);
        assert_eq!(high.annual_taxable_income, money(2_325_000));
        assert_eq!(high.annual_tax, money(281_250));
        assert_eq!(high.annual_cess, money(11_250));
        assert_eq!(high.monthly, money(24_375));
    }

    #[test]
    fn overrides_apply_known_keys_and_ignore_the_rest() {
        let mut config = StatutoryConfig::default();
        config.apply_overrides(&[
            ("epf_wage_ceiling".into(), Decimal::new(20_000, 0)),
            ("esi_gross_threshold".into(), Decimal::new(25_000, 0)),
            ("epf_employee_percent".into(), Decimal::new(10, 0)),
            ("tds_cess_percent".into(), Decimal::new(0, 0)),
            ("unknown_key".into(), Decimal::new(1, 0)),
            // Out-of-range values are ignored, not applied.
            ("epf_employer_percent".into(), Decimal::new(-1, 0)),
            ("esi_employee_percent".into(), Decimal::new(101, 0)),
        ]);
        assert_eq!(config.epf_wage_ceiling, money(20_000));
        assert_eq!(config.esi_gross_threshold, money(25_000));
        assert_eq!(config.epf_employee_percent, Decimal::new(10, 0));
        assert_eq!(config.tds.cess_percent, Decimal::ZERO);
        assert_eq!(config.epf_employer_percent, EPF_EMPLOYER_PERCENT);
        assert_eq!(config.esi_employee_percent, ESI_EMPLOYEE_PERCENT);
    }

    #[test]
    fn breakdown_totals_are_consistent() {
        let out = preview(input(80_000, Some(40_000)), &StatutoryConfig::default());
        assert_eq!(
            out.employee_deductions,
            out.epf.employee + out.esi.employee + out.professional_tax + out.tds.monthly
        );
        assert_eq!(
            out.employer_contributions,
            out.epf.employer + out.esi.employer
        );
        assert_eq!(out.net_pay_preview, out.gross - out.employee_deductions);
        // 80,000 gross is above the ESI threshold.
        assert!(!out.esi.applicable);
    }

    #[test]
    fn negative_inputs_are_treated_as_zero() {
        let out = preview(
            StatutoryInput {
                gross: Money::from_decimal(Decimal::new(-50_000, 2)),
                basic: Some(Money::from_decimal(Decimal::new(-10_000, 2))),
            },
            &StatutoryConfig::default(),
        );
        assert_eq!(out.gross, Money::zero());
        assert_eq!(out.basic, Money::zero());
        assert_eq!(out.employee_deductions, Money::zero());
        assert_eq!(out.net_pay_preview, Money::zero());
    }
}
