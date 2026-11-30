# CareDesk-Core
## Author & License
Created and maintained by **Francis Kariuki**. Licensed under the [MIT License](LICENSE).

CareDesk Core is a multi-tenant white-label SaaS management platform built with TypeScript, Express, and Node.js (`node:sqlite`) for clinics, dispensaries, chemists, and hospitals. It uses a clean, light, fast-loading interface without glassmorphism.

## Visual & Design System

- **Primary Accent:** Deep Medical Teal (`#0F766E`)
- **Secondary Surface / Background:** Cool Alabaster / Slate (`#F8FAFC`)
- **Action Accent:** Vibrant Coral Orange (`#F97316`)
- **Footer:** Dark / Black background (`#090D16`)
- **Hero Media:** Static hero imagery (`hero-care.png`) without animations

## Multi-Tenant Workspaces & Architecture

- **Tenant Isolation (`/c/:slug` & Subdomains):** Isolated workspaces for clinics, chemists, dispensaries, and hospitals with dedicated storefronts, service and OTC catalogs, health blog posts, careers, patient portals, and staff desks.
- **RBAC vs. Studio Separation:**
  - **Admin:** Controls RBAC roles, permissions, staff accounts, and operations.
  - **IT (`IT Guy`):** Controls Studio visual theme settings (colors, tagline, hero image) and content/technical panels.
  - **Attendant & Custom Roles:** Granular permissions per workspace with role-aware login routing.
- **Patient Portal & Staff Desk:** PIN-authenticated patient access, visit/request tracking, counter receipts, and staff intake workflows.

## Subscription Tiers (Bronze, Silver & Gold)

Available across **Monthly**, **Quarterly**, and **Yearly** billing cycles:

| Tier | Monthly Visits (+15% buffer) | Staff Capacity | Focus |
| :--- | :--- | :--- | :--- |
| **Bronze** | Up to 150 | Up to 2 active staff | Small clinics & starter counters |
| **Silver** | Up to 600 | Up to 6 active staff | Growing clinics & chemists |
| **Gold** | Up to 2,500 | High-capacity staff | Busy clinics, dispensaries & small hospitals |

When a subscription expires, custom white-label branding resets to defaults and new intake writes pause until renewed, while existing patient records remain accessible.

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
## Author & License

Created and maintained by **Francis Kariuki**.
