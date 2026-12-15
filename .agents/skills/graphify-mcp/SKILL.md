---
name: graphify-mcp
description: Official Graphify Knowledge Graph & MCP skill — Remote codebase knowledge graph and context provider via https://api.graphify.net/mcp. Activate when searching architecture graphs, querying question-focused context with line provenance, viewing project stats, or inspecting shared knowledge graphs.
---

# Graphify Codebase Knowledge Graph (MCP Integration)

Graphify transforms codebases, documentation, SQL schemas, and configuration into a persistent, queryable knowledge graph exposed via the Model Context Protocol (MCP).

---

## 1. Connection Configuration

The MCP connection is configured in:
- Workspace Customization: [`.agents/mcp_config.json`](file:///d:/Work%20Space/Project/TalentTwin/.agents/mcp_config.json)
- Project Standard: [`.mcp.json`](file:///d:/Work%20Space/Project/TalentTwin/.mcp.json)
- Environment Variables: [`.env`](file:///d:/Work%20Space/Project/TalentTwin/.env)

```json
{
  "mcpServers": {
    "graphify": {
      "url": "https://api.graphify.net/mcp",
      "serverUrl": "https://api.graphify.net/mcp",
      "headers": {
        "Authorization": "Bearer pc_key_16e87a84_FwD1uPZ5VOv-Oq-Yn5mTF4bw0cFXnkQ-v1ut8vwbAyE"
      }
    }
  }
}
```

---

## 2. Available MCP Tools

| Tool Name | Type | Description |
|---|---|---|
| `list_projects` | Private | Lists ready private knowledge projects under this account |
| `resolve_project` | Private | Resolves a project name to its stable project ID |
| `search_evidence` | Private | Searches published source evidence with file paths and line provenance |
| `query_context` | Private | Returns question-focused private context with source citations |
| `get_project_stats` | Private | Returns statistics for the current published graph version |
| `get_graph_report` | Private | Returns the published architecture report from private R2 storage |
| `list_shared_projects` | Shared | Lists today's shared GitHub Trending knowledge graphs |
| `resolve_shared_project` | Shared | Resolves a public repository name to a shared knowledge-graph slug |
| `search_shared_evidence` | Shared | Searches source evidence in a shared public repository graph |
| `query_shared_context` | Shared | Returns question-focused context with citations from a shared graph |
| `get_shared_project_stats` | Shared | Returns graph statistics and provenance for a shared project |
| `get_shared_graph_report` | Shared | Returns architecture report for a shared public graph |
| `get_trust_info` | System | Returns platform isolation, RLS security, and data-use guarantees |

---

## 3. Privacy & Security Guarantees

- **No Training**: Customer source and graph data are never used for model training.
- **Tenant Isolation**: Organization and workspace isolation is enforced by PostgreSQL RLS.
- **Artifact Security**: Private artifacts require Worker authorization and are never served from a public bucket.
- **Transport**: Secured via HTTPS with Bearer token authentication.
