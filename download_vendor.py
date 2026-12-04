"""Downloads the frontend libraries into js/vendor so the PWA works offline.
Run once after cloning: python download_vendor.py
"""
import os
import urllib.request

LIBS = {
    "dexie.min.js": "https://cdn.jsdelivr.net/npm/dexie@4.0.11/dist/dexie.min.js",
    "chart.umd.min.js": "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js",
    "lucide.min.js": "https://cdn.jsdelivr.net/npm/lucide@0.468.0/dist/umd/lucide.min.js",
    "jspdf.umd.min.js": "https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js",
    "xlsx.full.min.js": "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js",
}

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "js", "vendor")
os.makedirs(out, exist_ok=True)
for name, url in LIBS.items():
    target = os.path.join(out, name)
    if os.path.exists(target) and os.path.getsize(target) > 1000:
        print("skip", name)
        continue
    print("downloading", name)
    with urllib.request.urlopen(url, timeout=90) as response:
        data = response.read()
    with open(target, "wb") as handle:
        handle.write(data)
    print("  saved", len(data), "bytes")
