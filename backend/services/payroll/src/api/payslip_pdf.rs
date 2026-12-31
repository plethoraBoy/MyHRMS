//! Payslip PDF rendering with `printpdf`: pure Rust, no shelling out to an
//! external tool. Text only (built-in Helvetica/Courier), so no font files are
//! needed at runtime.

use chrono::Utc;
use printpdf::{
    BuiltinFont, Mm, Op, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions, Point, Pt, TextItem,
};
use rust_decimal::Decimal;
use std::cell::Cell;

use super::dto::PayslipRow;

const PAGE_WIDTH_MM: f32 = 210.0;
const PAGE_HEIGHT_MM: f32 = 297.0;
const MARGIN_MM: f32 = 18.0;
const LINE_H: f32 = 5.5;
const FOOTER_MM: f32 = 12.0;

#[derive(Debug, Clone, Copy, Default)]
pub(super) struct PayslipPdfContext<'a> {
    pub company: Option<&'a str>,
    pub employee_name: Option<&'a str>,
    pub employee_number: Option<&'a str>,
    pub designation: Option<&'a str>,
}

struct Line {
    text: String,
    x: f32,
    y: f32,
    size: f32,
    bold: bool,
}
impl Line {
    fn new(text: impl Into<String>, x: f32, y: f32, size: f32, bold: bool) -> Self {
        Self {
            text: text.into(),
            x,
            y,
            size,
            bold,
        }
    }
}

fn sanitize(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\t' => ' ',
            c if (' '..='~').contains(&c) => c,
            _ => '?',
        })
        .collect()
}
fn txt(line: &Line) -> Vec<Op> {
    vec![
        Op::StartTextSection,
        Op::SetFont {
            font: PdfFontHandle::Builtin(if line.bold {
                BuiltinFont::HelveticaBold
            } else {
                BuiltinFont::Helvetica
            }),
            size: Pt(line.size),
        },
        Op::SetTextCursor {
            pos: Point::new(Mm(line.x), Mm(line.y)),
        },
        Op::ShowText {
            items: vec![TextItem::Text(sanitize(&line.text))],
        },
        Op::EndTextSection,
    ]
}
#[allow(dead_code)]
fn _hr(_y: f32) -> Vec<Op> {
    vec![]
}
fn fmt_money(v: Decimal) -> String {
    format!("{v:.2}")
}
fn month_name(month: i32) -> &'static str {
    match month {
        1 => "January",
        2 => "February",
        3 => "March",
        4 => "April",
        5 => "May",
        6 => "June",
        7 => "July",
        8 => "August",
        9 => "September",
        10 => "October",
        11 => "November",
        12 => "December",
        _ => "Month",
    }
}

/// Renders a single-payslip PDF.
pub(super) fn render_payslip(
    ctx: PayslipPdfContext<'_>,
    payslip: &PayslipRow,
    items: &[(String, String, String, Decimal)],
) -> Vec<u8> {
    let currency = payslip.currency.trim();
    let period = format!(
        "{} {}",
        month_name(payslip.period_month),
        payslip.period_year
    );
    let mut ops: Vec<Op> = Vec::new();
    let y = Cell::new(278.0f32);

    let mut push = |text: String, x: f32, size: f32, bold: bool| {
        let yy = y.get();
        ops.extend(txt(&Line::new(text, x, yy, size, bold)));
        y.set(yy - LINE_H);
    };

    // Header
    let company = ctx
        .company
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Company");
    push(company.to_string(), MARGIN_MM, 16.0, true);
    push("Payslip".to_string(), MARGIN_MM, 11.0, false);
    push(
        format!(
            "Period: {period} ({:04}-{:02})",
            payslip.period_year, payslip.period_month
        ),
        MARGIN_MM,
        10.0,
        false,
    );
    push(
        format!("Generated on: {}", Utc::now().format("%d %b %Y")),
        MARGIN_MM,
        9.0,
        false,
    );
    y.set(y.get() - 2.0);
    push("-".repeat(95), MARGIN_MM, 8.0, false);

    // Employee details
    push("Employee Details".to_string(), MARGIN_MM, 11.0, true);
    let emp_name = ctx.employee_name.unwrap_or("Employee");
    push(format!("Name: {emp_name}"), MARGIN_MM, 10.0, false);
    if let Some(no) = ctx.employee_number.filter(|s| !s.trim().is_empty()) {
        push(format!("Employee No: {no}"), MARGIN_MM, 10.0, false);
    }
    if let Some(desig) = ctx.designation.filter(|s| !s.trim().is_empty()) {
        push(format!("Designation: {desig}"), MARGIN_MM, 10.0, false);
    }
    push(
        format!("Employee ID: {}", payslip.employee_id),
        MARGIN_MM,
        9.0,
        false,
    );
    y.set(y.get() - 2.0);
    push("-".repeat(95), MARGIN_MM, 8.0, false);

    // Table header
    push("Earnings / Deductions".to_string(), MARGIN_MM, 11.0, true);
    let header = format!(
        "{:<10} {:<34} {:<10} {:>12}",
        "Code",
        "Component",
        "Type",
        format!("Amount ({currency})")
    );
    push(header, MARGIN_MM, 9.0, true);
    push("-".repeat(95), MARGIN_MM, 8.0, false);

    let mut earnings_total = Decimal::ZERO;
    let mut deductions_total = Decimal::ZERO;
    if items.is_empty() {
        push(
            "(No component lines recorded)".to_string(),
            MARGIN_MM,
            9.0,
            false,
        );
    } else {
        for (code, name, kind, amount) in items {
            let kind_l = kind.to_lowercase();
            if kind_l == "deduction" {
                deductions_total += *amount;
            } else {
                earnings_total += *amount;
            }
            let row = format!(
                "{:<10} {:<34} {:<10} {:>12}",
                trunc(code, 10),
                trunc(name, 34),
                trunc(&kind_l, 10),
                fmt_money(*amount)
            );
            push(row, MARGIN_MM, 9.0, false);
        }
    }
    push("-".repeat(95), MARGIN_MM, 8.0, false);

    // Totals
    y.set(y.get() - 1.0);
    push(
        format!("{:<56} {:>12}", "Gross Earnings", fmt_money(payslip.gross)),
        MARGIN_MM,
        10.0,
        false,
    );
    push(
        format!(
            "{:<56} {:>12}",
            "Total Deductions",
            fmt_money(payslip.deductions)
        ),
        MARGIN_MM,
        10.0,
        false,
    );
    push("-".repeat(95), MARGIN_MM, 8.0, false);
    push(
        format!(
            "{:<56} {:>12}",
            "NET PAY",
            format!("{} {}", currency, fmt_money(payslip.net))
        ),
        MARGIN_MM,
        12.0,
        true,
    );
    y.set(y.get() - 2.0);
    push(
        format!(
            "Generated (system): {}",
            payslip.generated_at.format("%Y-%m-%d %H:%M UTC")
        ),
        MARGIN_MM,
        8.0,
        false,
    );

    // Signature block
    y.set(y.get() - 12.0);
    push(
        "__________________________          __________________________".to_string(),
        MARGIN_MM,
        9.0,
        false,
    );
    push(
        "Employee Signature                  Authorized Signatory".to_string(),
        MARGIN_MM,
        9.0,
        false,
    );
    y.set(y.get() - 4.0);
    push(
        "This is a system-generated payslip.".to_string(),
        MARGIN_MM,
        8.0,
        false,
    );

    // Footer
    ops.extend(txt(&Line::new(
        "MyHRMS • Confidential",
        MARGIN_MM,
        FOOTER_MM,
        8.0,
        false,
    )));
    ops.extend(txt(&Line::new(
        "Page 1 of 1",
        PAGE_WIDTH_MM - MARGIN_MM - 20.0,
        FOOTER_MM,
        8.0,
        false,
    )));

    let page = PdfPage::new(Mm(PAGE_WIDTH_MM), Mm(PAGE_HEIGHT_MM), ops);
    let mut document = PdfDocument::new("Payslip");
    let mut warnings = Vec::new();
    document
        .with_pages(vec![page])
        .save(&PdfSaveOptions::default(), &mut warnings)
}

fn trunc(value: &str, max: usize) -> String {
    value.chars().take(max).collect()
}
