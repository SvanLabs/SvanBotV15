#!/usr/bin/env python3
"""Generate a machine-readable SBOM (CycloneDX 1.5 or SPDX 2.3) for SvanBot V15.

Stdlib only. Reads package.blood, package.lock, and (optionally) the bundled
font files. Does not depend on Blood or any third-party package.

Usage:
    python3 tools/sbom.py --out sbom.cdx.json
    python3 tools/sbom.py --format spdx --out sbom.spdx.json
    python3 tools/sbom.py --checksums target/svan target/svan.web -o sbom.cdx.json

Exit codes: 0 on success, 1 on parse/validation error.
"""

import argparse
import hashlib
import json
import os
import re
import sys
import uuid
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read_text(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def parse_package_blood(text):
    name = re.search(r'name:\s*"([^"]+)"', text)
    version = re.search(r'version:\s*"([^"]+)"', text)
    toolchain = re.search(r'toolchain:\s*"([^"]+)"', text)
    entry = re.search(r'entry:\s*"([^"]+)"', text)
    if not (name and version and toolchain):
        raise ValueError("package.blood: missing name/version/toolchain")
    return {
        "name": name.group(1),
        "version": version.group(1),
        "toolchain": toolchain.group(1),
        "entry": entry.group(1) if entry else None,
    }


def parse_package_lock(text):
    # Extract each LockedDep { ... } block.
    blocks = re.findall(r"LockedDep\s*\{([^}]*)\}", text, re.S)
    deps = []
    for b in blocks:
        def field(key):
            m = re.search(rf"{key}:\s*\"([^\"]*)\"", b)
            return m.group(1) if m else None
        # deps: ["a", "b"]
        dm = re.search(r"deps:\s*\[([^\]]*)\]", b)
        deps_list = re.findall(r'"([^"]+)"', dm.group(1)) if dm else []
        # caps: [.Clock, .Fs]
        cm = re.search(r"caps:\s*\[([^\]]*)\]", b)
        caps = re.findall(r"\.([A-Za-z]+)", cm.group(1)) if cm else []
        dep = {
            "name": field("name"),
            "url": field("url"),
            "version": field("version"),
            "ref": field("ref"),
            "commit": field("commit"),
            "hash": field("hash"),
            "path": field("path"),
            "deps": deps_list,
            "caps": caps,
        }
        if not dep["name"]:
            raise ValueError("package.lock: LockedDep missing name")
        deps.append(dep)
    if not deps:
        raise ValueError("package.lock: no LockedDep entries found")
    return deps


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


FONT_FILES = [
    ("src/web/page/saira.woff2", "Saira", "Omnibus-Type", "OFL-1.1"),
    ("src/web/page/martian-mono.woff2", "Martian Mono", "Evil Martians", "OFL-1.1"),
    ("src/web/page/familjen-grotesk.woff2", "Familjen Grotesk", "Familjen Sthlm", "OFL-1.1"),
]


def build_components(deps, include_fonts=True, root=ROOT):
    components = []
    for d in deps:
        comp = {
            "type": "library",
            "bom-ref": f"pkg:blood/{d['name']}@{d['version']}",
            "name": d["name"],
            "version": d["version"],
            "purl": f"pkg:github/anomalyco/blood@{d['commit']}?path={d['path']}",
            "supplier": {"name": "anomalyco (Blood upstream)"},
            "properties": [
                {"name": "blood:url", "value": d["url"]},
                {"name": "blood:commit", "value": d["commit"]},
                {"name": "blood:path", "value": d["path"]},
            ],
        }
        if d["hash"]:
            alg, val = d["hash"].split(":", 1)
            comp["hashes"] = [{"alg": alg.upper(), "content": val}]
        if d["caps"]:
            comp["properties"].append({"name": "blood:caps", "value": ",".join(d["caps"])})
        if d["ref"]:
            comp["properties"].append({"name": "blood:ref", "value": d["ref"]})
        comp["licenses"] = [{"license": {"name": "Upstream Blood (see package.lock)"}}]
        components.append(comp)

    if include_fonts:
        for relpath, name, supplier, lic in FONT_FILES:
            full = os.path.join(root, relpath)
            if not os.path.exists(full):
                continue
            comp = {
                "type": "file",
                "bom-ref": f"file:{relpath}",
                "name": name,
                "version": "subsetted-woff2",
                "description": f"Bundled font asset {relpath}",
                "hashes": [{"alg": "SHA-256", "content": sha256_file(full)}],
                "licenses": [{"license": {"id": lic}}],
                "properties": [
                    {"name": "file:path", "value": relpath},
                    {"name": "supplier", "value": supplier},
                ],
            }
            components.append(comp)
    return components


def build_dependencies(deps, project_ref):
    # project depends on direct deps only (those not listed as transitive of another)
    transitive = set()
    for d in deps:
        for x in d["deps"]:
            transitive.add(x)
    direct = [d["name"] for d in deps if d["name"] not in transitive]
    deps_list = [{"ref": project_ref, "dependsOn": [f"pkg:blood/{n}@{next(d['version'] for d in deps if d['name']==n)}" for n in direct]}]
    for d in deps:
        if d["deps"]:
            deps_list.append({
                "ref": f"pkg:blood/{d['name']}@{d['version']}",
                "dependsOn": [f"pkg:blood/{x}@{next(dd['version'] for dd in deps if dd['name']==x)}" for x in d["deps"]],
            })
    return deps_list


def build_cyclonedx(pkg, deps, checksums=None, include_fonts=True, root=ROOT):
    project_ref = f"pkg:svan/{pkg['name']}@{pkg['version']}"
    components = build_components(deps, include_fonts=include_fonts, root=root)
    doc = {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{uuid.uuid4()}",
        "version": 1,
        "metadata": {
            "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "tools": [{"vendor": "SvanLabs", "name": "tools/sbom.py", "version": "1"}],
            "component": {
                "type": "application",
                "bom-ref": project_ref,
                "name": pkg["name"],
                "version": pkg["version"],
                "description": "SvanBot V15: six-max no-limit hold'em bot (Blood)",
                "licenses": [{"license": {"id": "MIT", "name": "MIT OR Apache-2.0"}}],
                "properties": [
                    {"name": "blood:toolchain", "value": pkg["toolchain"]},
                    {"name": "blood:entry", "value": pkg["entry"] or ""},
                ],
            },
        },
        "components": components,
        "dependencies": build_dependencies(deps, project_ref),
    }
    if checksums:
        doc["metadata"]["component"]["properties"].append(
            {"name": "release:checksums", "value": json.dumps(checksums)}
        )
    return doc


def build_spdx(pkg, deps, checksums=None):
    # SPDX 2.3 minimal document.
    doc_namespace = "https://github.com/SvanLabs/SvanBotV15"
    packages = []
    # project
    proj = {
        "SPDXID": "SPDXRef-svan",
        "name": pkg["name"],
        "versionInfo": pkg["version"],
        "filesAnalyzed": False,
        "licenseConcluded": "MIT OR Apache-2.0",
        "licenseDeclared": "MIT OR Apache-2.0",
        "copyrightText": "Copyright SvanLabs",
        "externalRefs": [{"referenceCategory": "PACKAGE-MANAGER", "referenceType": "purl", "referenceLocator": f"pkg:svan/{pkg['name']}@{pkg['version']}"}],
    }
    packages.append(proj)
    for d in deps:
        spdx_id = "SPDXRef-blood-" + d["name"].replace(".", "-")
        p = {
            "SPDXID": spdx_id,
            "name": d["name"],
            "versionInfo": d["version"],
            "filesAnalyzed": False,
            "licenseConcluded": "NOASSERTION",
            "licenseDeclared": "NOASSERTION",
            "copyrightText": "NOASSERTION",
            "externalRefs": [{"referenceCategory": "PACKAGE-MANAGER", "referenceType": "purl", "referenceLocator": f"pkg:github/anomalyco/blood@{d['commit']}?path={d['path']}"}],
        }
        if d["hash"]:
            alg, val = d["hash"].split(":", 1)
            p["checksums"] = [{"algorithm": alg.upper(), "checksumValue": val}]
        packages.append(p)
    # relationships
    relationships = [{"spdxElementId": "SPDXRef-DOCUMENT", "relatedSpdxElement": "SPDXRef-svan", "relationshipType": "DESCRIBES"}]
    transitive = set()
    for d in deps:
        for x in d["deps"]:
            transitive.add(x)
    direct = [d["name"] for d in deps if d["name"] not in transitive]
    for n in direct:
        relationships.append({"spdxElementId": "SPDXRef-svan", "relatedSpdxElement": "SPDXRef-blood-" + n.replace(".", "-"), "relationshipType": "DEPENDS_ON"})
    for d in deps:
        for x in d["deps"]:
            relationships.append({"spdxElementId": "SPDXRef-blood-" + d["name"].replace(".", "-"), "relatedSpdxElement": "SPDXRef-blood-" + x.replace(".", "-"), "relationshipType": "DEPENDS_ON"})
    doc = {
        "spdxVersion": "SPDX-2.3",
        "dataLicense": "CC0-1.0",
        "SPDXID": "SPDXRef-DOCUMENT",
        "name": f"{pkg['name']}-{pkg['version']}",
        "documentNamespace": doc_namespace,
        "creationInfo": {
            "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "creators": ["Tool: tools/sbom.py"],
        },
        "packages": packages,
        "relationships": relationships,
    }
    if checksums:
        doc["comment"] = "Release artifact checksums: " + json.dumps(checksums)
    return doc


def main():
    ap = argparse.ArgumentParser(description="Generate SBOM for SvanBot V15")
    ap.add_argument("--format", choices=["cyclonedx", "spdx"], default="cyclonedx")
    ap.add_argument("--out", "-o", default="-", help="Output file (default stdout)")
    ap.add_argument("--root", default=ROOT, help="Project root")
    ap.add_argument("--checksums", nargs="*", default=None, help="Release artifact paths to SHA-256")
    ap.add_argument("--no-fonts", action="store_true")
    args = ap.parse_args()

    root = args.root
    pkg = parse_package_blood(read_text(os.path.join(root, "package.blood")))
    deps = parse_package_lock(read_text(os.path.join(root, "package.lock")))

    checksums = None
    if args.checksums:
        checksums = {}
        for p in args.checksums:
            full = p if os.path.isabs(p) else os.path.join(root, p)
            if not os.path.exists(full):
                raise FileNotFoundError(f"checksum target does not exist: {full}")
            checksums[p] = sha256_file(full)

    if args.format == "cyclonedx":
        doc = build_cyclonedx(pkg, deps, checksums, include_fonts=not args.no_fonts, root=root)
    else:
        doc = build_spdx(pkg, deps, checksums)

    out = json.dumps(doc, indent=2) + "\n"
    if args.out == "-":
        sys.stdout.write(out)
    else:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(out)
        print(f"wrote {args.out}", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"sbom.py error: {e}", file=sys.stderr)
        sys.exit(1)
