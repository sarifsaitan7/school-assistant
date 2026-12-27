# School Assistant PWA

Offline-first, mobile-first Progressive Web App (PWA) for managing student records, participation logs, and parent feedback reminders.

## Features
- **3-table relational LocalStorage database**: `Students_Master`, `Participation_Log`, and `Parent_Feedback_Reminders` linked by `Student_ID`.
- **Dashboard**: Summary counts (`Total Students`, `Performers` vs `Less performers`), pending reminders due today/overdue, school quick-filters, and recent participation logs.
- **Students**: Instant search (name, father name, class, phone, remarks, feedback) + filter chips for School, Class/Section, Category Status, and Talent Tags, plus Call/WhatsApp parent actions and a full Student Detail drawer.
- **AI Entry**: Type or dictate English/Hinglish notes, parse with Gemini structured JSON output (or paste JSON manually without an API key), review/edit the parsed preview, and Confirm & Save.
- **Reminders**: Pending reminders sorted by due date (overdue & due today on top) with one-tap Mark Done / Reopen.
- **Data Backup**: Full JSON backup/restore (all 3 tables) and Google Sheets CSV import/export matching the exact `Students_Master` columns.
- **Settings Modal**: Save your Gemini API Key locally in browser LocalStorage (never hardcoded) and select a fast Gemini model (default: `gemini-3.5-flash-lite`).

## Install on Android
Open the deployed HTTPS site in Chrome on Android, tap the **⋮ menu**, and select **Install app** (or **Add to Home screen**).
