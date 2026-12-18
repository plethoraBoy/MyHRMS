//! Payslip PDF rendering with `printpdf`: pure Rust, no shelling out to an
//! external tool. Text only (built-in Helvetica/Courier), so no font files are
//! needed at runtime.

use chrono::Utc;
use printpdf::{
    BuiltinFont, Mm, Op, PdfDocument, PdfFontHandle, PdfPage, PdfSaveOptions, Point, Pt, TextItem,
};
use rust_decimal::Decimal;

use super::dto::PayslipRow;

const PAGE_WIDTH_MM: f32 = 210.0;
const PAGE_HEIGHT_MM: f32 = 297.0;
const MARGIN_MM: f32 = 20.0;
const FIRST_LINE_MM: f32 = 275.0;
const LAST_LINE_MM: f32 = 30.0;
const LINE_HEIGHT_MM: f32 = 6.0;
const FOOTER_MM: f32 = 12.0;

/// One line of flowing text, positioned at an absolute x offset.
struct TextLine {
    text: String,
    x_mm: f32,
    size_pt: f32,
    bold: bool,
}

impl TextLine {
    fn new(text: impl Into<String>, x_mm: f32, size_pt: f32, bold: bool) -> Self {
        Self {
            text: text.into(),
            x_mm,
            size_pt,
            bold,
        }
    }
}

/// Renders a single-payslip PDF. `items` are `(code, name, kind, amount)` rows
/// as served by `get_payslip`.
pub(super) fn render_payslip(
    company: Option<&str>,
    payslip: &PayslipRow,
    items: &[(String, String, String, Decimal)],
) -> Vec<u8> {
    let currency = payslip.currency.trim();
    let period = format!("{:04}-{:02}", payslip.period_year, payslip.period_month);
    let mut lines = Vec::new();

    lines.push(TextLine::new("PAYSLIP", MARGIN_MM, 20.0, true));
    if let Some(company) = company.filter(|name| !name.trim().is_empty()) {
        lines.push(TextLine::new(company.trim(), MARGIN_MM, 12.0, true));
    }
    lines.push(TextLine::new(String::new(), MARGIN_MM, 6.0, false));
    lines.push(TextLine::new(
        format!("Period: {period}"),
        MARGIN_MM,
        10.0,
        false,
    ));
    lines.push(TextLine::new(
        format!("Employee: {}", payslip.employee_id),
        MARGIN_MM,
        10.0,
        false,
    ));
    lines.push(TextLine::new(
        format!("Currency: {currency}"),
        MARGIN_MM,
        10.0,
        false,
    ));
    lines.push(TextLine::new(
        format!(
            "Payslip generated: {}",
            payslip.generated_at.format("%Y-%m-%d %H:%M UTC")
        ),
        MARGIN_MM,
        9.0,
        false,
    ));
    lines.push(TextLine::new(
        format!("PDF generated: {}", Utc::now().format("%Y-%m-%d %H:%M UTC")),
        MARGIN_MM,
        9.0,
        false,
    ));
    lines.push(TextLine::new(String::new(), MARGIN_MM, 6.0, false));

    lines.push(TextLine::new("Components", MARGIN_MM, 12.0, true));
    lines.push(TextLine::new(
        component_row("Code", "Name", "Kind", "Amount"),
        MARGIN_MM,
        9.0,
        false,
    ));
    let mut current_kind: Option<&str> = None;
    for (code, name, kind, amount) in items {
        if current_kind != Some(kind.as_str()) {
            lines.push(TextLine::new(
                format!("{}s", title_case(kind)),
                MARGIN_MM,
                10.0,
                true,
            ));
            current_kind = Some(kind.as_str());
        }
        lines.push(TextLine::new(
            component_row(code, name, kind, &amount.to_string()),
            MARGIN_MM,
            9.0,
            false,
        ));
    }
    if items.is_empty() {
        lines.push(TextLine::new(
            "(no component items recorded)",
            MARGIN_MM,
            9.0,
            false,
        ));
    }
    lines.push(TextLine::new(String::new(), MARGIN_MM, 6.0, false));

    lines.push(TextLine::new(
        format!("Gross:      {} {currency}", payslip.gross),
        MARGIN_MM,
        10.0,
        false,
    ));
    lines.push(TextLine::new(
        format!("Deductions: {} {currency}", payslip.deductions),
        MARGIN_MM,
        10.0,
        false,
    ));
    lines.push(TextLine::new(
        format!("Net:        {} {currency}", payslip.net),
        MARGIN_MM,
        11.0,
        true,
    ));

    render_pages(&lines)
}

fn title_case(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// Monospaced column row so amounts stay aligned without a table layout engine.
fn component_row(code: &str, name: &str, kind: &str, amount: &str) -> String {
    format!(
        "{:<12} {:<40} {:<10} {:>12}",
        truncate(code, 12),
        truncate(name, 40),
        truncate(kind, 10),
        truncate(amount, 12)
    )
}

fn truncate(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

/// Built-in PDF fonts use single-byte encodings; replace anything outside
/// printable ASCII so a stray glyph in a component name cannot corrupt output.
fn sanitize(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\t' => ' ',
            c if (' '..='~').contains(&c) => c,
            _ => '?',
        })
        .collect()
}

fn text_ops(line: &TextLine, y_mm: f32) -> Vec<Op> {
    vec![
        Op::StartTextSection,
        Op::SetFont {
            font: PdfFontHandle::Builtin(if line.bold {
                BuiltinFont::HelveticaBold
            } else {
                BuiltinFont::Helvetica
            }),
            size: Pt(line.size_pt),
        },
        Op::SetTextCursor {
            pos: Point::new(Mm(line.x_mm), Mm(y_mm)),
        },
        Op::ShowText {
            items: vec![TextItem::Text(sanitize(&line.text))],
        },
        Op::EndTextSection,
    ]
}

fn render_pages(lines: &[TextLine]) -> Vec<u8> {
    let lines_per_page = ((FIRST_LINE_MM - LAST_LINE_MM) / LINE_HEIGHT_MM).floor() as usize;
    let mut chunks: Vec<&[TextLine]> = lines.chunks(lines_per_page.max(1)).collect();
    if chunks.is_empty() {
        chunks.push(&[]);
    }
    let page_count = chunks.len();
    let mut pages = Vec::with_capacity(page_count);
    for (index, chunk) in chunks.iter().enumerate() {
        let mut ops = Vec::new();
        for (line_index, line) in chunk.iter().enumerate() {
            let y = FIRST_LINE_MM - line_index as f32 * LINE_HEIGHT_MM;
            ops.extend(text_ops(line, y));
        }
        ops.extend(text_ops(
            &TextLine::new("Generated by MyHRMS", MARGIN_MM, 8.0, false),
            FOOTER_MM,
        ));
        ops.extend(text_ops(
            &TextLine::new(
                format!("Page {} of {page_count}", index + 1),
                PAGE_WIDTH_MM - MARGIN_MM - 18.0,
                8.0,
                false,
            ),
            FOOTER_MM,
        ));
        pages.push(PdfPage::new(Mm(PAGE_WIDTH_MM), Mm(PAGE_HEIGHT_MM), ops));
    }
    let mut document = PdfDocument::new("Payslip");
    let mut warnings = Vec::new();
    document
        .with_pages(pages)
        .save(&PdfSaveOptions::default(), &mut warnings)
}
