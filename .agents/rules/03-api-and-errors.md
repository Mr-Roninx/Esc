---
trigger: glob
globs: "src/**/{controllers,routes,handlers,services,api}/**/*.{ts,js,py,go,java,cs}"
description: "API contracts and error handling for backend code."
---

# API Contracts & Errors

- Use correct HTTP status codes. Never return `200` for a failure.
- Never catch an error just to return an empty list, `0`, or a default object.
- User-facing error messages are plain, everyday language. No stack traces, SQL, exception names, or jargon. Log technical detail server-side only.
- Never rename keys, change types, or change status codes of existing endpoints without approval and updating every consumer.
- Before editing an endpoint, find and check all its callers (frontend and internal).
