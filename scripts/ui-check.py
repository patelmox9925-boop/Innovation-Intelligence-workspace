"""Optional browser check of the real UI against `npm run demo` (needs: pip install playwright && playwright install chromium).
Walks form -> analysis -> every tab -> chat -> revise at desktop and phone width and fails on console errors or horizontal overflow."""
import re, sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:5173"
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None  # optional folder for full-page screenshots of every tab
TABS = ["Overview", "Similar projects", "Feature overlap", "Evidence", "Innovation gaps", "Blueprint", "Ask and refine", "Revise idea"]
problems = []
with sync_playwright() as p:
    b = p.chromium.launch()
    for name, w, h in [("desktop", 1280, 900), ("phone", 390, 844)]:
        pg = b.new_page(viewport={"width": w, "height": h})
        pg.on("console", lambda m: problems.append(f"console: {m.text[:200]}") if m.type in ("error", "warning") else None)
        pg.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
        pg.goto(f"{BASE}/#/")
        pg.get_by_role("button", name="Load example").click()
        pg.get_by_role("button", name="Analyze idea").click()
        pg.wait_for_url(re.compile(r"#/analysis/"))
        pg.get_by_text("Finished").wait_for(timeout=90000)
        for t in TABS:
            pg.get_by_role("tab", name=re.compile(t)).click()
            pg.wait_for_timeout(150)
            if SHOTS:
                pg.screenshot(path=f"{SHOTS}/{name}-{t.split()[0].lower()}.png", full_page=True)
            ov = pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
            if ov > 0:
                problems.append(f"{name}: horizontal overflow {ov}px on '{t}'")
        pg.get_by_role("tab", name=re.compile("Ask and refine")).click()
        pg.get_by_role("button", name=re.compile("stand apart")).click()
        # Loading state: while the answer streams, Send becomes Stop and the suggestion chips are hidden.
        pg.get_by_role("button", name="Stop").wait_for(timeout=5000)
        pg.get_by_text("Demo answer").first.wait_for(timeout=15000)
        pg.get_by_text("Suggested next questions").wait_for(timeout=15000)
        # Markdown rendering of the saved answer: real elements, no raw markers left in the visible text.
        ans = pg.locator("[role=tabpanel] li").filter(has_text="Demo answer").last
        counts = ans.evaluate("""el => ({
            h: el.querySelectorAll('h3,h4').length, strong: el.querySelectorAll('strong').length,
            nested: el.querySelectorAll('ul ul').length, ol: el.querySelectorAll('ol > li').length,
            table: el.querySelectorAll('table th').length, pre: el.querySelectorAll('pre code').length,
            inline: el.querySelectorAll(':not(pre) > code').length, text: el.innerText })""")
        for k, need in [("h", 2), ("strong", 3), ("nested", 1), ("ol", 3), ("table", 3), ("pre", 1), ("inline", 2)]:
            if counts[k] < need:
                problems.append(f"{name}: markdown answer has {counts[k]} {k} elements, expected at least {need}")
        for marker in ["**", "###", "```", "|---"]:
            if marker in counts["text"]:
                problems.append(f"{name}: raw markdown marker {marker!r} visible in the answer")
        if not pg.get_by_role("button", name="Send").is_visible():
            problems.append(f"{name}: Send button did not come back after the answer")
        if SHOTS:
            pg.screenshot(path=f"{SHOTS}/{name}-chat-after.png", full_page=True)
        print(f"{name}: walked {len(TABS)} tabs and chat")
    b.close()
print("PROBLEMS:" if problems else "OK: no console errors, no overflow")
for x in problems:
    print(" -", x)
sys.exit(1 if problems else 0)
