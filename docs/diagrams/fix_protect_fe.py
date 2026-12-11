import pathlib

p = pathlib.Path("apps/web/src/modules/platform/components/platform-view.tsx")
s = p.read_text(encoding="utf-8")

old = """          <Button
            variant="ghost"
            size="xs"
            disabled={statusMutation.isPending}
            onClick={() =>
              statusMutation.mutate({
                id: row.id,
                status: row.status === "active" ? "suspended" : "active",
              })
            }
          >
            {row.status === "active" ? "Suspend" : "Activate"}
          </Button>"""

new = """          {row.slug !== "platform" && row.slug !== "default" ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={statusMutation.isPending}
              onClick={() =>
                statusMutation.mutate({
                  id: row.id,
                  status: row.status === "active" ? "suspended" : "active",
                })
              }
            >
              {row.status === "active" ? "Suspend" : "Activate"}
            </Button>
          ) : null}"""

if old not in s:
    print("NOT FOUND")
else:
    s = s.replace(old, new, 1)
    p.write_text(s, encoding="utf-8")
    print("REPLACED")
