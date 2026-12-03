#!/usr/bin/env python3
"""
zAds MV3 Static Ruleset Compiler
Downloads official open-source filter lists (EasyList, EasyPrivacy, uBlock Origin,
Peter Lowe's List) and compiles them into validated Chrome/Edge Manifest V3
declarativeNetRequest JSON rulesets.

Usage:
    python scripts/build_rules.py
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
RULES_DIR = ROOT_DIR / "rules"

MAX_RULES_PER_FILE = 100_000
MAX_TOTAL_RULES = 300_000

SOURCES = {
    "easylist": [
        "https://easylist.to/easylist/easylist.txt",
    ],
    "privacy": [
        "https://easylist.to/easylist/easyprivacy.txt",
    ],
    "ublock": [
        "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt",
        "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0",
    ],
}

RESOURCE_TYPE_MAP = {
    "script": "script",
    "image": "image",
    "stylesheet": "stylesheet",
    "css": "stylesheet",
    "xmlhttprequest": "xmlhttprequest",
    "xhr": "xmlhttprequest",
    "subdocument": "sub_frame",
    "sub_frame": "sub_frame",
    "frame": "sub_frame",
    "object": "object",
    "object-subrequest": "object",
    "font": "font",
    "media": "media",
    "ping": "ping",
    "beacon": "ping",
    "websocket": "websocket",
    "other": "other",
    "document": "main_frame",
    "doc": "main_frame",
}

ALL_NON_MAIN_TYPES = [
    "script",
    "image",
    "stylesheet",
    "xmlhttprequest",
    "sub_frame",
    "object",
    "font",
    "media",
    "ping",
    "websocket",
    "other",
]

UNSUPPORTED_OPTIONS = {
    "removeparam",
    "csp",
    "redirect",
    "redirect-rule",
    "badfilter",
    "empty",
    "mp4",
    "inline-script",
    "inline-font",
    "popup",
    "popunder",
    "generichide",
    "genericblock",
    "elemhide",
    "specifichide",
    "webrtc",
    "denyallow",
    "replace",
    "uritransform",
    "header",
    "permissions",
    "cname",
    "ehide",
    "ghide",
    "shide",
    "all",
}

COSMETIC_MARKERS = ("##", "#@#", "#?#", "#@$#", "#$#", "#@%#", "#%#", "$$", "$@$")
DOMAIN_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$")


def is_ascii_printable(text: str) -> bool:
    return all(33 <= ord(ch) <= 126 for ch in text)


def fetch_url(url: str, timeout: int = 30) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "zAds-RuleBuilder/1.0 (+https://github.com/imzahan/zAds)"
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    return raw.decode("utf-8", errors="ignore")


def split_pattern_and_options(line: str) -> tuple[str, str]:
    """Split an ABP rule into (pattern, options_str) if options exist."""
    if "$" not in line:
        return line, ""
    idx = line.rfind("$")
    pattern = line[:idx]
    options = line[idx + 1 :]
    # Heuristic: if options contain '/' or '=' with URL-like paths and no known option tokens,
    # it might be a '$' inside a URL path, though rare in ABP.
    if not options:
        return pattern, ""
    return pattern, options


def validate_url_filter(url_filter: str) -> bool:
    if not url_filter or len(url_filter) < 3 or len(url_filter) > 512:
        return False
    if not is_ascii_printable(url_filter):
        return False
    # Reject regex-like patterns or lookaheads
    if "(?!" in url_filter or "(?=" in url_filter:
        return False
    if url_filter.startswith("/") and url_filter.endswith("/") and len(url_filter) > 2:
        return False
    # Reject trivial wildcard-only filters
    stripped = url_filter.strip("*|^")
    if len(stripped) < 3:
        return False
    # '||' is only valid at the start of urlFilter in Chrome DNR
    if "||" in url_filter[2:]:
        return False
    # '|' is only valid at start or end (excluding leading '||')
    inner = url_filter[2:] if url_filter.startswith("||") else (
        url_filter[1:] if url_filter.startswith("|") else url_filter
    )
    if inner.endswith("|"):
        inner = inner[:-1]
    if "|" in inner:
        return False
    return True


def parse_options(options_str: str) -> dict[str, Any] | None:
    if not options_str:
        return {}

    raw_opts = [o.strip() for o in options_str.split(",") if o.strip()]
    pos_types: set[str] = set()
    neg_types: set[str] = set()
    domain_type: str | None = None
    inc_domains: list[str] = []
    exc_domains: list[str] = []

    for opt in raw_opts:
        key_part = opt.split("=", 1)[0].lower()
        negated = key_part.startswith("~")
        clean_key = key_part[1:] if negated else key_part

        if clean_key in UNSUPPORTED_OPTIONS:
            return None

        if clean_key in ("third-party", "3p"):
            domain_type = "firstParty" if negated else "thirdParty"
            continue
        if clean_key in ("first-party", "1p"):
            domain_type = "thirdParty" if negated else "firstParty"
            continue
        if clean_key in ("match-case", "important"):
            # Safe to ignore or treat as normal rule; match-case can be skipped if needed
            continue

        if clean_key in RESOURCE_TYPE_MAP:
            mapped = RESOURCE_TYPE_MAP[clean_key]
            if negated:
                neg_types.add(mapped)
            else:
                pos_types.add(mapped)
            continue

        if clean_key in ("domain", "from") and "=" in opt:
            val = opt.split("=", 1)[1].strip()
            for d in val.split("|"):
                d = d.strip().lower()
                if not d:
                    continue
                is_exc = d.startswith("~")
                d_clean = d[1:] if is_exc else d
                if not is_ascii_printable(d_clean) or "*" in d_clean or not DOMAIN_RE.match(d_clean):
                    return None
                if is_exc:
                    exc_domains.append(d_clean)
                else:
                    inc_domains.append(d_clean)
            continue

        # Any unknown option -> skip rule safely so we never miscompile
        return None

    condition_extras: dict[str, Any] = {}

    if pos_types and neg_types:
        return None
    if pos_types:
        condition_extras["resourceTypes"] = sorted(pos_types)
    elif neg_types:
        remaining = [t for t in ALL_NON_MAIN_TYPES if t not in neg_types]
        if not remaining:
            return None
        condition_extras["resourceTypes"] = remaining

    if domain_type:
        condition_extras["domainType"] = domain_type
    if inc_domains:
        condition_extras["initiatorDomains"] = sorted(set(inc_domains))
    if exc_domains:
        condition_extras["excludedInitiatorDomains"] = sorted(set(exc_domains))

    return condition_extras


def convert_line(line: str) -> dict[str, Any] | None:
    line = line.strip()
    if not line or line.startswith("!") or line.startswith("["):
        return None

    # Skip cosmetic / scriptlet / HTML filters
    for marker in COSMETIC_MARKERS:
        if marker in line:
            return None

    is_exception = False
    if line.startswith("@@"):
        is_exception = True
        line = line[2:]

    pattern, options_str = split_pattern_and_options(line)
    if not validate_url_filter(pattern):
        return None

    extras = parse_options(options_str)
    if extras is None:
        return None

    condition: dict[str, Any] = {"urlFilter": pattern}
    condition.update(extras)

    if is_exception:
        return {
            "priority": 2,
            "action": {"type": "allow"},
            "condition": condition,
        }
    return {
        "priority": 1,
        "action": {"type": "block"},
        "condition": condition,
    }


def rule_dedup_key(rule: dict[str, Any]) -> tuple[Any, ...]:
    cond = rule["condition"]
    return (
        rule["action"]["type"],
        cond["urlFilter"],
        cond.get("domainType", ""),
        tuple(cond.get("resourceTypes", ())),
        tuple(cond.get("initiatorDomains", ())),
        tuple(cond.get("excludedInitiatorDomains", ())),
    )


def compile_ruleset(name: str, urls: list[str], budget: int) -> list[dict[str, Any]]:
    raw_lines: list[str] = []
    for url in urls:
        print(f"[{name}] Fetching {url} ...")
        text = fetch_url(url)
        lines = text.splitlines()
        print(f"[{name}]   -> {len(lines):,} raw lines")
        raw_lines.extend(lines)

    seen: set[tuple[Any, ...]] = set()
    allow_rules: list[dict[str, Any]] = []
    block_rules: list[dict[str, Any]] = []

    for line in raw_lines:
        converted = convert_line(line)
        if not converted:
            continue
        key = rule_dedup_key(converted)
        if key in seen:
            continue
        seen.add(key)
        if converted["action"]["type"] == "allow":
            allow_rules.append(converted)
        else:
            block_rules.append(converted)

    # Prioritize exception rules first so site compatibility is preserved,
    # then fill remaining budget with block rules.
    combined = allow_rules[: min(len(allow_rules), budget // 4)]
    remaining = budget - len(combined)
    combined.extend(block_rules[:remaining])

    final_rules: list[dict[str, Any]] = []
    for idx, rule in enumerate(combined, start=1):
        final_rules.append(
            {
                "id": idx,
                "priority": rule["priority"],
                "action": rule["action"],
                "condition": rule["condition"],
            }
        )

    print(
        f"[{name}] Compiled {len(final_rules):,} valid MV3 rules "
        f"({sum(1 for r in final_rules if r['action']['type'] == 'allow'):,} allow, "
        f"{sum(1 for r in final_rules if r['action']['type'] == 'block'):,} block)"
    )
    return final_rules


def main() -> int:
    RULES_DIR.mkdir(parents=True, exist_ok=True)
    total_count = 0
    remaining_global = MAX_TOTAL_RULES

    for name, urls in SOURCES.items():
        budget = min(MAX_RULES_PER_FILE, remaining_global)
        rules = compile_ruleset(name, urls, budget)
        out_path = RULES_DIR / f"{name}.json"
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(rules, f, separators=(",", ":"))
        total_count += len(rules)
        remaining_global -= len(rules)
        size_mb = out_path.stat().st_size / (1024 * 1024)
        print(f"[{name}] Saved {out_path.relative_to(ROOT_DIR)} ({size_mb:.2f} MB)")

    print(f"\nTotal static rules generated: {total_count:,}")
    if total_count < 100_000:
        print("ERROR: Expected at least 100,000 total static rules!", file=sys.stderr)
        return 1
    if total_count > MAX_TOTAL_RULES:
        print("ERROR: Exceeded 300,000 static rule budget!", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
