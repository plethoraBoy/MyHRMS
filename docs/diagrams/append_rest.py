import pathlib

rest = r"""
    <svg class="edges" viewBox="0 0 1400 900" aria-hidden="true">
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1 L9 5 L0 9 Z" fill="context-stroke"/></marker>
      </defs>
      <!-- Browser -> Web App -->
      <path class="accent" d="M170,260 C170,330 170,360 170,420" marker-end="url(#arrow)"/>
      <rect class="el bg" x="90" y="330" width="160" height="14" rx="2"></rect>
      <text class="el" x="100" y="341">browser / https</text>
      <!-- Web App -> Gateway -->
      <path class="accent" d="M280,500 C360,500 400,500 460,500" marker-end="url(#arrow)"/>
      <rect class="el bg" x="310" y="482" width="140" height="14" rx="2"></rect>
      <text class="el" x="320" y="493">api + jwt</text>
      <!-- Gateway -> Redis -->
      <path class="neutral dash" d="M520,560 C520,620 520,660 520,720" marker-end="url(#arrow)"/>
      <rect class="el bg" x="460" y="635" width="120" height="14" rx="2"></rect>
      <text class="el" x="470" y="646">rate limit</text>
      <!-- Gateway -> Auth (representative) -->
      <path class="neutral" d="M590,500 C660,500 720,400 780,340" marker-end="url(#arrow)"/>
      <rect class="el bg" x="640" y="400" width="80" height="14" rx="2"></rect>
      <text class="el" x="650" y="411">/api/v1/*</text>
      <!-- Services group -> Postgres -->
      <path class="neutral" d="M1050,760 C1050,820 1050,840 860,860" marker-end="url(#arrow)"/>
      <rect class="el bg" x="920" y="830" width="80" height="14" rx="2"></rect>
      <text class="el" x="930" y="841">sql</text>
    </svg>

    <!-- GROUPS -->
    <div class="group gb" style="left:30px; top:30px; width:300px; height:520px;">
      <div class="g-label">Client</div>
    </div>
    <div class="group ga" style="left:380px; top:60px; width:280px; height:620px;">
      <div class="g-label">Edge &amp; Cache</div>
    </div>
    <div class="group gb" style="left:720px; top:30px; width:650px; height:780px;">
      <div class="g-label">Backend Services (Rust/Axum)</div>
    </div>
    <div class="group ga" style="left:380px; top:700px; width:280px; height:170px;">
      <div class="g-label">Data</div>
    </div>

    <!-- NODES: Client -->
    <div class="node" style="left:125px; top:90px;">
      <div class="tile"><img src="%%ICON_browser%%" alt=""></div>
      <div class="name">Browser</div>
      <div class="role">user</div>
    </div>
    <div class="node" style="left:125px; top:420px;">
      <div class="tile"><img src="%%ICON_nextjs%%" alt=""><img class="dk" src="%%ICON_nextjs%%" alt=""></div>
      <div class="name">Next.js Web</div>
      <div class="role">apps/web :3000</div>
    </div>

    <!-- Gateway -->
    <div class="node" style="left:465px; top:200px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">API Gateway</div>
      <div class="role">axum :8080</div>
    </div>

    <!-- Redis -->
    <div class="node" style="left:465px; top:720px;">
      <div class="tile"><img src="%%ICON_redis%%" alt=""></div>
      <div class="name">Redis</div>
      <div class="role">rate limit :6379</div>
    </div>

    <!-- Postgres -->
    <div class="node" style="left:465px; top:760px; transform: translateY(40px);">
      <!-- moved down visually not easy; better place inside Data group -->
    </div>
"""
p = pathlib.Path("hrms-overview.html")
p.write_text(p.read_text(encoding="utf-8") + rest, encoding="utf-8")
print("done rest1")
