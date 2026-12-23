# Esc — Living Memory for Software

> **"Esc is not more. Esc is what matters."**  
> *Freedom from unnecessary complexity. Less noise. More control.*

---

## 01. What Is Esc?

**Esc** is the living memory of your software project.

In everyday language: **Esc connects the dots across your entire codebase.** It runs quietly on your computer, automatically watching your files as you work. Whenever you, your team, or your AI assistants make a change, Esc immediately tells you how that change connects to the rest of the application—and warns you if something will break before you save.

---

## 02. The Problem Esc Solves

Modern software has become deeply fragmented across multiple disconnected layers:
- The **User Interface (UI)** running on screens and browsers.
- The **Application Programming Interfaces (APIs)** routing network traffic.
- The **Backend Services** executing business rules and validations.
- The **Databases** storing customer data and transactions.

When a developer or AI assistant changes code in one file (such as renaming a button, modifying an API parameter, or altering a database column), nobody can hold all the cross-connections in their head:
1. **Hidden Breakages**: Changing a database column silently breaks an API route, which crashes a checkout screen three days later in production.
2. **AI Collisions**: AI coding assistants (like Cursor, Claude, or Copilot) edit files without awareness of other agents or developers, accidentally overwriting work or introducing regressions.
3. **Context Amnesia**: Every time an AI assistant opens a task, it starts with zero deep memory of your project's cross-layer architecture.

**Esc solves this by holding the complete, deterministic memory of your codebase in real time.**

---

## 03. The Core Superpowers (In Simple English)

### 1. The Complete Code Map
*See how your entire app fits together.*  
Instead of guessing which server file handles a button click, Esc traces the path automatically:
```
[ Screen Button: "Pay Now" ]
       ↓
[ Server Endpoint: POST /api/checkout ]
       ↓
[ Security Guard: requireSession() ]
       ↓
[ Database Table: Order (Amount, Status) ]
```
Click any element on your screen, and Esc shows you the exact code file and line numbers powering it.

### 2. The Break Warning (Impact Shield)
*Know what will break before you touch the code.*  
Before you delete a function or edit a variable, Esc runs an instant cross-check. Like an architectural X-ray, it highlights every screen, route, and database model that depends on that code. If a change is dangerous, Esc warns you upfront.

### 3. Traffic Control for AI & Teams
*No more overwritten code or conflicting edits.*  
When multiple developers or autonomous AI agents work on the same repository simultaneously, Esc acts as an intelligent traffic controller. It issues temporary editing locks so two agents never modify the same file at the same time.

### 4. Universal AI Plug
*Connect Esc directly into your favorite tools.*  
Esc includes a built-in Model Context Protocol (MCP) bridge. In one click, you can connect Esc into:
- **Claude Desktop**
- **Cursor**
- **VS Code**
- **Terminal & CLI**

Your AI assistants automatically gain access to Esc's living memory without you needing to copy-paste thousands of lines of context.

### 5. Always in Sync
*Instant updates while you type.*  
Esc does not require slow cloud re-indexing or manual scans. The moment you save a file, Esc's local watcher starts updating its memory. It re-reads only what changed, which takes a few seconds and longer on bigger projects.

---

## 04. Technical Architecture (Under the Hood)

For engineers and technical leads who want to understand the engine:

```
+-----------------------------------------------------------------------------------+
|                                ESC SYSTEM TOPOLOGY                                |
+-----------------------------------------------------------------------------------+
|  1. PRESENTATION PLANE (Z=0)                                                      |
|     React / Next.js / Vue / HTML Components, Forms, Buttons, Client State         |
+-----------------------------------------------------------------------------------+
|          ↕ (Cross-Plane Semantic Links & Dependency Traces)                       |
+-----------------------------------------------------------------------------------+
|  2. INTERFACE PLANE (Z=1)                                                         |
|     REST / RPC Routes, Middleware, Session Guards, Schema Validation Contracts    |
+-----------------------------------------------------------------------------------+
|          ↕ (Cross-Plane Semantic Links & Dependency Traces)                       |
+-----------------------------------------------------------------------------------+
|  3. DATA PLANE (Z=2)                                                              |
|     Prisma / SQL Models, DB Columns, Migration Ledgers, External Storage          |
+-----------------------------------------------------------------------------------+
|                                  ESC CORE DAEMON                                  |
|  - Incremental AST Engine (re-reads only changed files)                           |
|  - Distributed Lock & Fencing Coordinator (TTL lease management)                  |
|  - Local SQLite Fact Database & Append-Only Ledger (`.esc/`)                      |
|  - MCP Server (Model Context Protocol for Cursor & Claude)                        |
|  - REST & WebSocket Local Daemon (`http://localhost:3100`)                        |
+-----------------------------------------------------------------------------------+
```

### Key Engineering Invariants:
- **Offline & Private**: Esc runs 100% locally on your machine. Your source code and facts never leave your environment.
- **Deterministic Equivalence**: An incremental scan produces the exact same knowledge graph as a full clean scan (`Scan(All) ≡ Incremental(Edits)`).
- **Quick Answers**: On a project with 1,000 files, a "what breaks?" question took about half a second and a search about one second.
- **Memory Bounded**: Steady-state heap memory overhead remains below 15MB across thousands of sync cycles.

---

## 05. Command Line Reference

Esc provides an intuitive, deterministic CLI interface:

| Command | What It Does |
| :--- | :--- |
| `esc init` | Initializes Esc in your repository, creating `.esc/` configuration and agent guidelines. |
| `esc sync` | Runs a structural sync across all files, updating the living memory graph. |
| `esc watch` | Starts the background daemon that updates memory on every file save. |
| `esc blast "<symbol>"` | Computes the cross-plane impact of changing a symbol (e.g., `esc blast "PaymentCard"`). |
| `esc trace "<symbol>"` | Traces the 3-plane path from UI button to database model. |
| `esc serve [--port 3100]` | Launches the local visual workbench and WebSocket bridge. |
| `esc mcp` | Starts the Model Context Protocol server for AI assistant integration. |
| `esc context` | Emits token-optimized context cards directly into AI prompts. |
| `esc billing subscribe launch` | Activates the ₹49/month Launch Special plan for 25,000 automated operations. |

---

## 06. Transparent Pricing & Access

| Tier | Price | Monthly Quota | Best For |
| :--- | :--- | :--- | :--- |
| **Community** | **Free Forever** | 1,000 ops / month | Individual developers, local exploration, open-source projects |
| **Launch Special** | **₹49 / month** ($0.59) | 25,000 ops / month | Active developers & AI pair-programming (instant Razorpay/UPI) |
| **Pro Developer** | **$29 / month** | 25,000 ops / month | Professional engineers requiring extended API token integrations |
| **Team** | **$99 / month** | 100,000 ops / month | Engineering teams coordinating multi-agent workflows |

---

## 07. Core Brand Principle

# **Esc is not more.**
# **Esc is what matters.**

Every design decision, command, and interaction in Esc exists to eliminate cognitive noise and give software creators complete clarity over what they build.
