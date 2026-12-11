import pathlib

p = pathlib.Path("hrms-overview.html")
s = p.read_text(encoding="utf-8")

# 1. lang
s = s.replace('<html lang="en"><!-- set lang to the label language, e.g. "ja" for Japanese labels -->', '<html lang="en">')

# 2. title
s = s.replace("Example stack — stack-diagram", "Dorcos HRMS — Core Architecture")

# 3. header
old = """  <div class="eyebrow">Example</div>
  <h1>Example stack</h1>
  <p class="sub">Illustrative only: the stack behind <a href="https://example.com">example.com</a>, showing how the browser talks to the backend and the backing services.</p>"""
new = """  <div class="eyebrow">Enterprise HRMS</div>
  <h1>Dorcos HRMS</h1>
  <p class="sub">Core runtime: Next.js web app talks to the Rust/Axum API gateway; domain services persist to PostgreSQL and the gateway uses Redis for rate limiting (Docker Compose / local dev).</p>"""
if old not in s:
    print("NOT FOUND header")
else:
    s = s.replace(old, new, 1)
    p.write_text(s, encoding="utf-8")
    print("done")
