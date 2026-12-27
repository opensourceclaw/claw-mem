# Maintainers

This file lists the current maintainers of the claw-mem project.

Role assignments follow the current DevClaw seat mapping (`configs/role-mapping.json`,
protocol v4.5.3 / v11.1.0): **AgentRole** is the contract; persona names are the current
seat occupants.

| Role | Persona | AgentRole(s) | Responsibility | Contact |
|------|---------|--------------|----------------|---------|
| **A** (Project Lead / Architecture & Governance) | Jarvis | ArchitectAgent, ObserveAgent, GovernAgent | Product & architecture management — requirements, architecture, plan/design review, governance | — |
| **B** (Implementation) | Friday | CodeAgent, BuildAgent | Implementation & built-in quality — development, unit testing, release-candidate builds | — |
| **C** (Quality & Acceptance) | Karen | TestAgent | Independent quality control — system testing, exploratory testing, acceptance, release gatekeeping (veto power) | — |
| **Release & Operations** | Edith | ReleaseAgent, DeployAgent, OpsAgent | Release execution, deployment and operations — publishing, deploy verification, operational health | — |
| **Advisory** (Design Review) | Vision | AdvisoryAgent | Independent advisory review — second DESIGN-REVIEW signature | — |
| **Product Owner** | Peter | ProductOwner | Release approval and contract authority | — |

## Governance

claw-mem follows the A/B/C three-role governance model. See [GOVERNANCE.md](./GOVERNANCE.md) for details. Release & Operations, Advisory, and Product Owner operate alongside A/B/C under the current seat mapping; the Product Owner holds release-approval authority.

## Becoming a Maintainer

Contributors who demonstrate sustained commitment and quality contributions may be nominated as maintainers. See [GOVERNANCE.md](./GOVERNANCE.md#contributor-promotion-path) for the promotion path.

---

*Last updated: 2026-12-27*
