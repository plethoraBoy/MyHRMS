import pathlib

nodes = r"""
    <!-- Postgres -->
    <div class="node" style="left:465px; top:760px;">
      <div class="tile"><img src="%%ICON_postgresql%%" alt=""></div>
      <div class="name">PostgreSQL</div>
      <div class="role">17 · schemas</div>
    </div>

    <!-- Backend services (Rust/Axum) -->
    <div class="node" style="left:760px; top:100px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Auth</div>
      <div class="role">:8081</div>
    </div>
    <div class="node" style="left:910px; top:100px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Organization</div>
      <div class="role">:8082</div>
    </div>
    <div class="node" style="left:1060px; top:100px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Employee</div>
      <div class="role">:8083</div>
    </div>
    <div class="node" style="left:1210px; top:100px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Leave</div>
      <div class="role">:8084</div>
    </div>
    <div class="node" style="left:760px; top:280px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Notification</div>
      <div class="role">:8085</div>
    </div>
    <div class="node" style="left:910px; top:280px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Attendance</div>
      <div class="role">:8086</div>
    </div>
    <div class="node" style="left:1060px; top:280px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Payroll</div>
      <div class="role">:8087</div>
    </div>
    <div class="node" style="left:1210px; top:280px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Recruitment</div>
      <div class="role">:8088</div>
    </div>
    <div class="node" style="left:760px; top:460px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Performance</div>
      <div class="role">:8089</div>
    </div>
    <div class="node" style="left:910px; top:460px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Learning</div>
      <div class="role">:8090</div>
    </div>
    <div class="node" style="left:1060px; top:460px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Expense</div>
      <div class="role">:8091</div>
    </div>
    <div class="node" style="left:1210px; top:460px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">ServiceDesk</div>
      <div class="role">:8092</div>
    </div>
    <div class="node" style="left:760px; top:640px;">
      <div class="tile"><img src="%%ICON_rust%%" alt=""><img class="dk" src="%%ICON_rust_dark%%" alt=""></div>
      <div class="name">Onboarding</div>
      <div class="role">:8093</div>
    </div>

  </div><!-- end .canvas -->
  </div><!-- end .scroller -->
  <p class="foot">Icons: svgl / devicon (brand logos). Brand logos are trademarks of their owners. Built with <a href="https://github.com/anthropics/claude-code">stack-diagram</a> style.</p>
</div>
</body>
</html>
"""
p = pathlib.Path("hrms-overview.html")
p.write_text(p.read_text(encoding="utf-8") + nodes, encoding="utf-8")
print("done nodes")
