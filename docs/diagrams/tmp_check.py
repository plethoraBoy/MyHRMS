import pathlib

p = pathlib.Path("hrms-overview.html")
s = p.read_text(encoding="utf-8")
print(len(s))
