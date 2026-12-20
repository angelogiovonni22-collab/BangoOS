"""Synthetic WebKit and Chromium queue exercise. Pass the esbuild browser bundle as argv[1]."""
import os
import sys
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    for engine, binary in [(pw.webkit, os.getenv("WEBKIT_BIN")), (pw.chromium, os.getenv("CHROMIUM_BIN"))]:
        browser = engine.launch(executable_path=binary)
        for device in ["iPhone 13", "iPad Pro 11"]:
            context = browser.new_context(**pw.devices[device])
            page = context.new_page()
            page.route("https://fixture.invalid/**", lambda route: route.fulfill(
                content_type="text/html", body="<html><body>Queue fixture</body></html>"))
            page.goto("https://fixture.invalid/")
            def load():
                page.add_script_tag(path=sys.argv[1])
                page.evaluate("""() => {
                  window.user='a';
                  window.field = BOS.createBrowserFieldOfflineProviders(async () => ({companyId:'test',userId:window.user}));
                }""")
            load()
            context.set_offline(True)
            page.wait_for_function("!navigator.onLine", timeout=5000)
            key = page.evaluate("async()=> (await field.queue.enqueue({type:'checklist',payload:{test:true}})).id")
            context.set_offline(False)
            page.wait_for_function("navigator.onLine", timeout=5000)
            page.reload()
            load()
            assert page.evaluate("async()=> (await field.queue.list())[0].id") == key
            page.evaluate("window.user='b'")
            assert page.evaluate("field.queue.list()") == []
            page.evaluate("id=>field.queue.remove(id)", key)
            page.evaluate("window.user='a'")
            page.evaluate("id=>field.queue.setStatus(id,'failed')", key)
            assert page.evaluate("async()=> (await field.sync.getStatus()).state") == "pending"
            page.evaluate("id=>field.queue.setStatus(id,'synced')", key)
            assert page.evaluate("async()=> (await field.sync.getStatus()).state") == "idle"
            page.evaluate("id=>Promise.all([field.queue.remove(id),field.queue.setStatus(id,'synced')])", key)
            assert page.evaluate("field.queue.list()") == []
            print(engine.name, device, "offline persistence, reconnect, scope and removal PASS")
            context.close()
        browser.close()
