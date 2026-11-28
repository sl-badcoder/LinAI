"""Small manual playground: MCP discovery, location search, and gateway chat."""
import argparse
import asyncio
import json
import os
import sys
from datetime import timedelta

from dotenv import load_dotenv
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from openai import OpenAI


def show(value):
    print(json.dumps(value, indent=2, ensure_ascii=False))


async def explore(args):
    headers = {}
    if os.getenv("MCP_API_KEY"):
        headers["Authorization"] = f"Bearer {os.environ['MCP_API_KEY']}"
    url = os.getenv("MCP_URL", "https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp")
    async with streamablehttp_client(url, headers=headers, timeout=timedelta(seconds=60)) as (read, write, _):
        async with ClientSession(read, write, read_timeout_seconds=timedelta(seconds=60)) as session:
            info = await session.initialize()
            if args.command == "info":
                show(info.model_dump(mode="json", exclude_none=True))
            elif args.command == "locations":
                result = await session.call_tool("SuggestLocations", {"query": args.query, "language": args.language})
                show(result.model_dump(mode="json", exclude_none=True))
                if result.isError:
                    raise RuntimeError("The location tool reported an error.")
            else:
                tools = []
                cursor = None
                while True:
                    page = await session.list_tools(cursor=cursor)
                    tools.extend(page.tools)
                    cursor = page.nextCursor
                    if not cursor:
                        break
                if args.json:
                    show([tool.model_dump(mode="json", exclude_none=True) for tool in tools])
                else:
                    for tool in tools:
                        print(f"\n{tool.name}\n{tool.description}")


def gateway(args):
    key = os.getenv("LLM_GW_API_KEY")
    if not key:
        raise ValueError("Set LLM_GW_API_KEY in .env first (copy .env.example).")
    with OpenAI(api_key=key, base_url=os.getenv("LLM_BASE_URL", "https://llm.orange.sixt.com/v1"), timeout=60, max_retries=0) as client:
        if args.command == "models":
            for model in client.models.list():
                print(model.id)
        else:
            response = client.chat.completions.create(
                model=os.getenv("LLM_MODEL", "claude-haiku-5.5"),
                messages=[{"role": "system", "content": "You are a concise, helpful assistant."},
                          {"role": "user", "content": args.prompt}],
                max_tokens=512,
            )
            print(response.choices[0].message.content)


def main():
    load_dotenv(override=False)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("info", help="Show MCP server instructions and capabilities")
    tools = commands.add_parser("tools", help="List live MCP tools and descriptions")
    tools.add_argument("--json", action="store_true", help="Include complete input schemas")
    locations = commands.add_parser("locations", help="Search rental locations (read only)")
    locations.add_argument("query")
    locations.add_argument("--language", default="en")
    commands.add_parser("models", help="List models exposed by the LLM gateway")
    chat = commands.add_parser("chat", help="Send one prompt to the LLM gateway")
    chat.add_argument("prompt")
    args = parser.parse_args()
    try:
        if args.command in ("models", "chat"):
            gateway(args)
        else:
            asyncio.run(explore(args))
    except Exception as exc:
        # Avoid printing SDK exceptions that may include request details or credentials.
        if isinstance(exc, ValueError):
            print(str(exc), file=sys.stderr)
        else:
            print(f"Request failed ({type(exc).__name__}). Check connectivity, credentials, and the selected model. No automatic retries are made to the LLM gateway.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
