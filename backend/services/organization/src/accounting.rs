//! Accounting/ERP journal adapter for subscription billing.
//!
//! The mapping is pure: the API handler reads billing rows and hands them in,
//! so the double-entry rules are unit-testable without a database or HTTP.
//!
//! Fixed chart of accounts (the documented contract for ERP import):
//!
//! | code | account              |
//! |------|----------------------|
//! | 1010 | Bank                 |
//! | 1100 | Accounts Receivable  |
//! | 2200 | Tax Payable          |
//! | 4000 | Subscription Revenue |
//!
//! Entries:
//! - invoice: debit 1100 for the invoice total, credit 4000 for the revenue
//!   (total minus tax) and credit 2200 for the tax when it is non-zero.
//! - payment: debit 1010 and credit 1100 for the recorded amount.
//!
//! The `tax_amount` column carries the tax booked on that row (only the 2200
//! line), so summing it reconciles the tax liability. Revenue is derived as
//! total minus tax so every document balances even for legacy invoices whose
//! subtotal was never stored. Draft/void invoices and payments that are not
//! `recorded` are filtered out by the caller.

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use uuid::Uuid;

/// One fixed account of the export chart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Account {
    pub code: &'static str,
    pub name: &'static str,
}

pub const BANK: Account = Account {
    code: "1010",
    name: "Bank",
};
pub const ACCOUNTS_RECEIVABLE: Account = Account {
    code: "1100",
    name: "Accounts Receivable",
};
pub const TAX_PAYABLE: Account = Account {
    code: "2200",
    name: "Tax Payable",
};
pub const SUBSCRIPTION_REVENUE: Account = Account {
    code: "4000",
    name: "Subscription Revenue",
};

/// A subscription invoice as needed by the journal (one document).
#[derive(Debug, Clone)]
pub struct InvoiceEntry {
    pub number: i64,
    pub organisation: String,
    pub plan: String,
    pub total: Decimal,
    pub tax_amount: Decimal,
    pub tax_label: String,
    pub currency: String,
    pub created_at: DateTime<Utc>,
}

/// A recorded subscription payment against an invoice.
#[derive(Debug, Clone)]
pub struct PaymentEntry {
    pub id: Uuid,
    pub invoice_number: i64,
    pub organisation: String,
    pub provider: String,
    pub amount: Decimal,
    pub currency: String,
    pub created_at: DateTime<Utc>,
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
    pub tax_amount: Decimal,
    pub source: &'static str,
}

const SOURCE_INVOICE: &str = "subscription_invoice";
const SOURCE_PAYMENT: &str = "subscription_payment";

fn money(value: Decimal) -> Decimal {
    value.round_dp(2)
}

fn currency(value: &str) -> String {
    value.trim().to_uppercase()
}

#[allow(clippy::too_many_arguments)]
fn line(
    entry_date: NaiveDate,
    document_number: &str,
    account: Account,
    description: String,
    debit: Decimal,
    credit: Decimal,
    currency: &str,
    tax_amount: Decimal,
    source: &'static str,
) -> JournalLine {
    JournalLine {
        entry_date,
        document_number: document_number.to_owned(),
        account,
        description,
        debit: money(debit),
        credit: money(credit),
        currency: currency.to_owned(),
        tax_amount: money(tax_amount),
        source,
    }
}

/// Double-entry rows for one invoice: AR debit, revenue credit, tax credit.
pub fn invoice_lines(entry: &InvoiceEntry) -> Vec<JournalLine> {
    let date = entry.created_at.date_naive();
    let document = format!("INV-{}", entry.number);
    let currency = currency(&entry.currency);
    let total = money(entry.total);
    let tax = money(entry.tax_amount.max(Decimal::ZERO));
    let revenue = total - tax;
    let mut lines = vec![
        line(
            date,
            &document,
            ACCOUNTS_RECEIVABLE,
            format!(
                "Invoice {document} - {} plan for {}",
                entry.plan, entry.organisation
            ),
            total,
            Decimal::ZERO,
            &currency,
            Decimal::ZERO,
            SOURCE_INVOICE,
        ),
        line(
            date,
            &document,
            SUBSCRIPTION_REVENUE,
            format!(
                "Subscription revenue {document} - {} plan for {}",
                entry.plan, entry.organisation
            ),
            Decimal::ZERO,
            revenue,
            &currency,
            Decimal::ZERO,
            SOURCE_INVOICE,
        ),
    ];
    if tax != Decimal::ZERO {
        let label = entry.tax_label.trim();
        let description = if label.is_empty() {
            format!("Tax on {document}")
        } else {
            format!("Tax on {document} ({label})")
        };
        lines.push(line(
            date,
            &document,
            TAX_PAYABLE,
            description,
            Decimal::ZERO,
            tax,
            &currency,
            tax,
            SOURCE_INVOICE,
        ));
    }
    lines
}

/// Double-entry rows for one payment: bank debit, AR credit.
pub fn payment_lines(entry: &PaymentEntry) -> Vec<JournalLine> {
    let date = entry.created_at.date_naive();
    let document = format!("PMT-{}", entry.id);
    let invoice = format!("INV-{}", entry.invoice_number);
    let currency = currency(&entry.currency);
    let amount = money(entry.amount);
    let description = format!(
        "Payment {document} for {invoice} via {} ({})",
        entry.provider.trim(),
        entry.organisation
    );
    vec![
        line(
            date,
            &document,
            BANK,
            description.clone(),
            amount,
            Decimal::ZERO,
            &currency,
            Decimal::ZERO,
            SOURCE_PAYMENT,
        ),
        line(
            date,
            &document,
            ACCOUNTS_RECEIVABLE,
            description,
            Decimal::ZERO,
            amount,
            &currency,
            Decimal::ZERO,
            SOURCE_PAYMENT,
        ),
    ]
}

/// All journal rows for the period, ordered by date, document and account.
pub fn journal_lines(invoices: &[InvoiceEntry], payments: &[PaymentEntry]) -> Vec<JournalLine> {
    let mut lines: Vec<JournalLine> = invoices
        .iter()
        .flat_map(invoice_lines)
        .chain(payments.iter().flat_map(payment_lines))
        .collect();
    lines.sort_by(|a, b| {
        (a.entry_date, &a.document_number, a.account.code).cmp(&(
            b.entry_date,
            &b.document_number,
            b.account.code,
        ))
    });
    lines
}

pub const CSV_HEADER: &str = "entry_date,document_number,account_code,account_name,description,debit,credit,currency,tax_amount,source";

/// RFC 4180 quoting for fields that contain a separator, quote or newline.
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
            "{},{},{},{},{},{},{},{},{},{}\n",
            line.entry_date,
            csv_field(&line.document_number),
            line.account.code,
            csv_field(line.account.name),
            csv_field(&line.description),
            amount(line.debit),
            amount(line.credit),
            csv_field(&line.currency),
            amount(line.tax_amount),
            line.source,
        ));
    }
    csv
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn at(year: i32, month: u32, day: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(year, month, day, 10, 0, 0).unwrap()
    }

    fn invoice(total: &str, tax: &str) -> InvoiceEntry {
        InvoiceEntry {
            number: 42,
            organisation: "Acme, Inc".into(),
            plan: "standard".into(),
            total: total.parse().unwrap(),
            tax_amount: tax.parse().unwrap(),
            tax_label: "GST".into(),
            currency: "inr".into(),
            created_at: at(2026, 1, 15),
        }
    }

    fn payment(amount: &str) -> PaymentEntry {
        PaymentEntry {
            id: Uuid::nil(),
            invoice_number: 42,
            organisation: "Acme, Inc".into(),
            provider: "stripe".into(),
            amount: amount.parse().unwrap(),
            currency: "INR".into(),
            created_at: at(2026, 1, 16),
        }
    }

    fn debits(lines: &[JournalLine]) -> Decimal {
        lines.iter().map(|line| line.debit).sum()
    }

    fn credits(lines: &[JournalLine]) -> Decimal {
        lines.iter().map(|line| line.credit).sum()
    }

    #[test]
    fn taxed_invoice_books_receivable_against_revenue_and_tax() {
        let lines = invoice_lines(&invoice("1180.00", "180.00"));
        assert_eq!(lines.len(), 3);
        let ar = lines
            .iter()
            .find(|line| line.account == ACCOUNTS_RECEIVABLE)
            .unwrap();
        assert_eq!(ar.debit, "1180.00".parse::<Decimal>().unwrap());
        assert_eq!(ar.credit, Decimal::ZERO);
        assert_eq!(ar.currency, "INR");
        assert_eq!(ar.document_number, "INV-42");
        assert_eq!(ar.source, SOURCE_INVOICE);
        let revenue = lines
            .iter()
            .find(|line| line.account == SUBSCRIPTION_REVENUE)
            .unwrap();
        assert_eq!(revenue.credit, "1000.00".parse::<Decimal>().unwrap());
        let tax = lines
            .iter()
            .find(|line| line.account == TAX_PAYABLE)
            .unwrap();
        assert_eq!(tax.credit, "180.00".parse::<Decimal>().unwrap());
        assert_eq!(tax.tax_amount, "180.00".parse::<Decimal>().unwrap());
        assert!(tax.description.contains("GST"));
        assert_eq!(debits(&lines), credits(&lines));
    }

    #[test]
    fn untaxed_invoice_has_no_tax_line() {
        let lines = invoice_lines(&invoice("500.00", "0.00"));
        assert_eq!(lines.len(), 2);
        assert_eq!(debits(&lines), credits(&lines));
    }

    #[test]
    fn revenue_is_total_minus_tax_so_legacy_rows_still_balance() {
        // A legacy invoice whose subtotal was never stored still balances.
        let lines = invoice_lines(&invoice("1180.00", "180.00"));
        assert_eq!(debits(&lines), credits(&lines));
    }

    #[test]
    fn payment_books_bank_against_receivable() {
        let lines = payment_lines(&payment("1180.00"));
        assert_eq!(lines.len(), 2);
        let bank = lines.iter().find(|line| line.account == BANK).unwrap();
        assert_eq!(bank.debit, "1180.00".parse::<Decimal>().unwrap());
        let ar = lines
            .iter()
            .find(|line| line.account == ACCOUNTS_RECEIVABLE)
            .unwrap();
        assert_eq!(ar.credit, "1180.00".parse::<Decimal>().unwrap());
        assert_eq!(
            ar.document_number,
            "PMT-00000000-0000-0000-0000-000000000000"
        );
        assert_eq!(ar.source, SOURCE_PAYMENT);
        assert_eq!(debits(&lines), credits(&lines));
    }

    #[test]
    fn combined_journal_is_ordered_and_balanced_per_document() {
        let lines = journal_lines(&[invoice("1180.00", "180.00")], &[payment("1180.00")]);
        assert_eq!(lines.len(), 5);
        // Invoice (Jan 15) before payment (Jan 16).
        assert_eq!(lines[0].document_number, "INV-42");
        assert_eq!(
            lines[4].document_number,
            "PMT-00000000-0000-0000-0000-000000000000"
        );
        let invoice_total: Decimal = lines
            .iter()
            .filter(|line| line.document_number == "INV-42")
            .map(|line| line.debit - line.credit)
            .sum();
        let payment_total: Decimal = lines
            .iter()
            .filter(|line| line.document_number.starts_with("PMT-"))
            .map(|line| line.debit - line.credit)
            .sum();
        assert_eq!(invoice_total, Decimal::ZERO);
        assert_eq!(payment_total, Decimal::ZERO);
    }

    #[test]
    fn csv_has_the_fixed_header_and_rfc4180_escaping() {
        let lines = journal_lines(&[invoice("1180.00", "180.00")], &[]);
        let csv = to_csv(&lines);
        let rows: Vec<&str> = csv.lines().collect();
        assert_eq!(rows[0], CSV_HEADER);
        assert_eq!(rows.len(), 4);
        // The organisation contains a comma: it must be quoted, not split.
        assert!(
            rows[1].contains("\"Invoice INV-42 - standard plan for Acme, Inc\""),
            "{}",
            rows[1]
        );
        assert!(rows[1].starts_with("2026-01-15,INV-42,1100,Accounts Receivable,"));
        assert!(rows[1].ends_with(",1180.00,0.00,INR,0.00,subscription_invoice"));
        let tax_row = rows
            .iter()
            .find(|row| row.contains(",2200,Tax Payable,"))
            .unwrap();
        assert!(
            tax_row.contains(",0.00,180.00,INR,180.00,subscription_invoice"),
            "{tax_row}"
        );
    }
}
