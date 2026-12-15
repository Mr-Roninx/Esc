#!/usr/bin/env python3
"""Utility script for querying Graphify MCP server via JSON-RPC over HTTP"""
import os
import sys
import json
import argparse
import urllib.request
import urllib.error

DEFAULT_API_URL = "https://api.graphify.net/mcp"
API_KEY = os.environ.get("GRAPHIFY_API_KEY", "")


def call_mcp_tool(tool_name: str, arguments: dict = None, url: str = DEFAULT_API_URL, api_key: str = API_KEY):
    arguments = arguments or {}
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": arguments,
        },
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "User-Agent": "TalentTwin-Graphify-Client/1.0",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            for line in raw.splitlines():
                if line.startswith("data:"):
                    data = json.loads(line[5:].strip())
                    return data.get("result", {})
    except urllib.error.HTTPError as e:
        print(f"HTTPError {e.code}: {e.read().decode('utf-8', errors='ignore')}", file=sys.stderr)
        return None
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        return None


def main():
    parser = argparse.ArgumentParser(description="Query Graphify Codebase Knowledge Graph MCP")
    parser.add_argument("--list", action="store_true", help="List registered private projects")
    parser.add_argument("--trust", action="store_true", help="Get trust and data isolation info")
    parser.add_argument("--shared", action="store_true", help="List shared trending knowledge graphs")
    parser.add_argument("--tool", type=str, help="Specific tool name to call")
    parser.add_argument("--args", type=str, default="{}", help="JSON arguments string")

    args = parser.parse_args()

    if args.list:
        res = call_mcp_tool("list_projects")
        print(json.dumps(res, indent=2))
    elif args.trust:
        res = call_mcp_tool("get_trust_info")
        print(json.dumps(res, indent=2))
    elif args.shared:
        res = call_mcp_tool("list_shared_projects")
        print(json.dumps(res, indent=2))
    elif args.tool:
        try:
            parsed_args = json.loads(args.args)
        except Exception:
            parsed_args = {}
        res = call_mcp_tool(args.tool, parsed_args)
        print(json.dumps(res, indent=2))
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
