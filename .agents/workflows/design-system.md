---
description: Study design references, extract principles into tokens, and build the component system before screens
---

1. Read docs/design-brief.md. Open every reference in docs/references/ and each linked site. Take notes on typography, color relationships, spacing rhythm, density, layout structure, motion, imagery, and tone of copy.
2. Write a short design thesis (3-5 sentences): what this product feels like and the signature moment.
3. Derive tokens (type scale, font pairing, color roles for light and dark, spacing, radius, elevation, motion, breakpoints). Verify contrast ratios numerically. Save as the project's token file and record in the brief.
4. STOP: show the token proposal and a type/color specimen. Wait for approval.
5. Build primitives with all states and variants: Button, Input, Textarea, Select, Checkbox, Radio, Switch, Card, Dialog, Drawer, Dropdown, Tabs, Table, Badge, Toast, Tooltip, Skeleton, EmptyState, ErrorState, Pagination.
6. Build a living specimen page (dev-only) that renders every primitive and state in light and dark.
7. Run a11y checks and capture screenshots at 360, 768, 1280 widths.
8. Run the critique checklist from rule 06 and iterate until it passes.
