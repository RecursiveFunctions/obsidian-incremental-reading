"""Bundle e2e: Live Preview text + whole image, then PDF right-drag region.

Run: make-vault.sh && launch-obs.sh && python3 scripts/e2e/t13.py
"""
import sys, time, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from obs import *


def open_mode(page, path, mode):
    page.evaluate("""async ([p, m]) => {
      const leaf = app.workspace.getLeaf('tab');
      await leaf.openFile(app.vault.getAbstractFileByPath(p));
      const st = leaf.getViewState();
      await leaf.setViewState({...st, state: {...st.state, mode: m, source: false}});
    }""", [path, mode])
    time.sleep(1.2)


def line_boxes(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.cm-content .cm-line'))
      .map(e => { const b = e.getBoundingClientRect(); return {x:b.left,y:b.top,w:b.width,h:b.height}; })
      .filter(b => b.w > 40 && b.h > 4).slice(0, 6)""")


def img_box(page):
    return page.evaluate("""() => {
      const img = app.workspace.activeLeaf.view.contentEl.querySelector('img');
      if (!img) return null;
      img.scrollIntoView({block:'center'});
      const b = img.getBoundingClientRect();
      return {x:b.left,y:b.top,w:b.width,h:b.height};
    }""")


def extracts(page, path="Reading.md"):
    return page.evaluate("""async (p) => {
      const plug = app.plugins.plugins['incremental-reading'];
      const s = await (plug.ledger || plug.store).load();
      return Array.from(s.elements.values())
        .filter(e => e.anchor && e.anchor.sourcePath === p)
        .map(e => ({text: e.text, quote: e.anchor.quote && e.anchor.quote.exact}));
    }""", path)


with sync_playwright() as pw:
    b, page = connect(pw)
    time.sleep(1)
    page.evaluate("() => { const b = Array.from(document.querySelectorAll('.modal button')).find(x => /trust/i.test(x.textContent)); if (b) b.click(); }")
    time.sleep(1)
    print("plugin", page.evaluate("() => !!app.plugins.plugins['incremental-reading']"))
    open_mode(page, "Reading.md", "source")
    page.keyboard.press("Alt+t")
    time.sleep(0.9)
    marked = any("topic" in (n or "").lower() for n in notices(page)[-3:])
    print("marked:", marked)
    if not marked:
        print("FAIL note not marked as a topic")
        sys.exit(1)
    boxes = line_boxes(page)
    print("lines", boxes)
    page.keyboard.down("Control")
    for a, c in [(0, 1), (2, 3)]:
        if c >= len(boxes):
            break
        A, C = boxes[a], boxes[c]
        page.mouse.move(A['x'] + 5, A['y'] + A['h'] / 2)
        page.mouse.down()
        page.mouse.move(C['x'] + C['w'] - 5, C['y'] + C['h'] / 2, steps=8)
        page.mouse.up()
        time.sleep(0.5)
    page.keyboard.up("Control")
    time.sleep(0.8)
    print("notices after text", notices(page)[-3:])
    bx = img_box(page)
    print("img", bx)
    if not bx or bx['w'] < 8:
        print("FAIL image not rendered: check figure.png resolves and the note is a topic")
        sys.exit(1)
    page.keyboard.down("Control")
    page.mouse.click(bx['x'] + bx['w'] / 2, bx['y'] + bx['h'] / 2)
    page.keyboard.up("Control")
    time.sleep(0.8)
    print("notices after image", notices(page)[-3:])
    n0 = len(extracts(page))
    page.keyboard.press("Alt+x")
    time.sleep(2.5)
    print("notices after commit", notices(page)[-4:])
    ex = extracts(page)
    print("extracts", ex)
    ok = len(ex) == n0 + 1 and any("![[figure.png]]" in (e['text'] or "") for e in ex)
    print("PASS image embed" if ok else "FAIL image embed")
    pdf = "/tmp/ir-vault/synthetic.pdf"
    if not os.path.exists(pdf):
        print("SKIP pdf phase: no synthetic.pdf in the vault (generate one in make-vault.sh)")
        sys.exit(0 if ok else 1)
    pn0 = len(extracts(page, "synthetic.pdf"))
    open_mode(page, "synthetic.pdf", "preview")
    pb = None
    for _ in range(15):
        pb = page.evaluate("""() => {
          const all = Array.from(document.querySelectorAll('.page[data-page-number="1"]'));
          const p = all.find(e => e.offsetParent && e.getBoundingClientRect().width > 10);
          if (!p) return null;
          p.scrollIntoView({block:'center'});
          const b = p.getBoundingClientRect();
          return {x:b.left,y:b.top,w:b.width,h:b.height};
        }""")
        if pb:
            break
        time.sleep(0.7)
    print("page", pb)
    if not pb:
        print("FAIL pdf page never rendered")
        sys.exit(1)
    page.keyboard.down("Control")
    page.mouse.move(pb['x'] + pb['w'] * 0.2, pb['y'] + pb['h'] * 0.2)
    page.mouse.down(button="right")
    page.mouse.move(pb['x'] + pb['w'] * 0.7, pb['y'] + pb['h'] * 0.5, steps=8)
    page.mouse.up(button="right")
    page.keyboard.up("Control")
    time.sleep(1.0)
    print("notices after pdf drag", notices(page)[-3:])
    page.keyboard.press("Alt+x")
    time.sleep(2.5)
    print("notices after pdf commit", notices(page)[-4:])
    pe = extracts(page, "synthetic.pdf")
    print("pdf extracts", pe)
    ok2 = len(pe) == pn0 + 1 and any("![[synthetic p1" in (e['text'] or "") for e in pe)
    print("PASS pdf region" if ok2 else "FAIL pdf region")
    sys.exit(0 if ok and ok2 else 1)