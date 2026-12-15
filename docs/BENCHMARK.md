# Benchmark v1 - Ground Truth Tasks

## Overview

This document defines the ground truth tasks for the M1 benchmark. Each task measures:
- Retrieval precision/recall versus a grep baseline
- Tokens returned by ESC vs grep
- Latency of MCP tool responses

## Benchmark Tasks (15+ tasks)

### Task 1: Exact Route Retrieval
- **Goal**: Find all Express/Next.js routes in a medium-sized SaaS application
- **Baseline**: `grep -r "app\\.get\\|app\\.post\\|router\\.get" --include="*.ts" --include="*.js" .`
- **Measure**: 
  - Precision: % of routes ESC finds that are valid
  - Recall: % of total routes found by grep that ESC also finds
  - Tokens returned by ESC
  - Latency of esc_context/esc_lookup calls

### Task 2: Symbol Extraction
- **Goal**: Extract all function/class symbols with signatures from a TypeScript codebase
- **Baseline**: `ctags -R .` or `grep -n "function\|class" --include="*.ts" -r . | head -50`
- **Measure**:
  - Precision: % of symbols ESC extracts that have valid names/signatures
  - Recall: % of total symbols found by baseline that ESC also extracts
  - Signature quality (one-line format)

### Task 3: Env Var Discovery
- **Goal**: Find all process.env usage and .env.example references
- **Baseline**: `grep -rn "process\\.env\\|\\.env\\.example" --include="*.ts" --include="*.js" .`
- **Measure**:
  - Precision: % of env var references ESC identifies that are actual env vars
  - Recall: % of env var references found by grep that ESC also identifies
  - Distinction between code usage and .env.example entries

### Task 4: Auth Signal Detection
- **Goal**: Detect auth middleware, getSession, auth(), getServerSession patterns
- **Baseline**: `grep -rn "getSession\\|auth()[^(]*\\|withAuth\\|getServerSession" --include="*.ts" --include="*.js" .`
- **Measure**:
  - Precision: % of auth signals ESC detects that are actual auth patterns
  - Recall: % of auth patterns found by baseline that ESC also detects
  - Correct labeling: public | session | role-checked | unknown

### Task 5: Model/Table Discovery
- **Goal**: Find Prisma/Drizzle model definitions and their columns
- **Baseline**: `grep -rn "model\\|pgTable\\|schema(" --include="*.ts" --include="*.js" .`
- **Measure**:
  - Precision: % of model discoveries by ESC that are valid Prisma/Drizzle models
  - Recall: % of models found by baseline that ESC also finds
  - Tenant key detection accuracy

### Task 6: Route-to-Handler Tracing
- **Goal**: Trace the flow from route definition to handler function
- **Baseline**: Manual code review / grep chain
- **Measure**:
  - Tokens returned for the full flow trace
  - Latency of esc_trace calls
  - Correctness of the traced path

### Task 7: Dependency Edge Detection
- **Goal**: Find all import/dependency edges between files
- **Baseline**: `grep -rn "from\\|import" --include="*.ts" --include="*.js" . | head -100`
- **Measure**:
  - Precision: % of edges ESC identifies that are valid imports
  - Recall: % of import edges found by baseline that ESC also identifies

### Task 8: Token Budget Compliance
- **Goal**: Verify that ESC context cards stay within token budgets
- **Baseline**: Manual token counting
- **Measure**:
  - Actual tokens per card type (file ~150, feature ~300, digest 2-3k)
  - Omitted items count and reason
  - Budget overflow events

### Task 9: Idempotency Verification
- **Goal**: Verify that a second sync with no changes does zero work
- **Baseline**: Wall clock time comparison
- **Measure**:
  - Time for first sync
  - Time for second sync (should be near-zero)
  - Number of new ledger entries (should be 0)

### Task 10: Doctor Health Checks
- **Goal**: Verify esc doctor reports correct health status
- **Baseline**: Manual check of each component
- **Measure**:
  - Time to run esc doctor
  - Number of health issues reported
  - Correctness of each check (DB integrity, config validity, etc.)

### Task 11: Rebuild Verification
- **Goal**: Verify esc rebuild recreates derived data correctly
- **Baseline**: Compare before/after state
- **Measure**:
  - Time to run esc rebuild
  - Consistency of file hashes before and after
  - Ledger integrity after rebuild

### Task 12: Route Auth Classification
- **Goal**: Verify auth level classification (public | session | role-checked | unknown)
- **Baseline**: Manual code review
- **Measure**:
  - Classification accuracy vs manual review
  - False positive/negative rates
  - Per-auth-type detection latency

### Task 13: Incremental File Processing
- **Goal**: Verify one-file sync processes only that file
- **Baseline**: Time comparison of full vs single-file sync
- **Measure**:
  - Time for full sync of N files
  - Time for sync of 1 file
  - Correctness: only the target file's hash is updated

### Task 14: Ledger Merge Driver
- **Goal**: Verify the union merge driver for JSONL works correctly
- **Baseline**: Manual merge test
- **Measure**:
  - Concurrent append test
  - Idempotency: running twice produces same state
  - Rename tracking: renamed files keep history

### Task 15: MCP Tool Response Latency
- **Goal**: Measure MCP tool p95 response time (no LLM)
- **Baseline**: Stopwatch timing
- **Measure**:
  - p95 latency of esc_context
  - p95 latency of esc_lookup
  - p95 latency of esc_trace
  - p95 latency of esc_impact

## Benchmark Infrastructure

### Fixtures
- `fixtures/nextjs-saas` - Next.js 14 SaaS app with auth, models, routes
- `fixtures/express-api` - Express.js API server with routes and models

### Runner
- `bench/runner.ts` - Automated benchmark execution
- Outputs JSON with all measured values

### Baselines
- Grep-based baseline results for each task
- CI will fail on regression beyond set thresholds

### Success Criteria
- All 15+ tasks pass their precision/recall thresholds
- MCP tool p95 <= 300 ms (no LLM)
- Cold parse-only scan: <= 10 s for 1,000 files
- Incremental sync of one file: <= 500 ms
- Memory <= 500 MB on 5,000 files