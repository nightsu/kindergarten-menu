# Domain Glossary

Canonical terms for `kindergarten-menu` (`kabu-menu`). Use these exact names in schemas, API routes, UI components, tickets, and tests.

| Term | Definition | Avoid Synonyms |
| :--- | :--- | :--- |
| **`MenuWeek`** | A published weekly menu keyed by `weekStart` (always the Monday calendar date `YYYY-MM-DD` in `Asia/Shanghai`). Contains 1–7 `MenuDay` entries (elastic for holidays and make-up workdays) and an optional content-addressed original image filename. | `Schedule`, `WeeklySheet`, `ISOWeek` |
| **`MenuDay`** | A single calendar date (`YYYY-MM-DD`, `weekday` `1..7` where `1=Monday`, `7=Sunday`) inside a `MenuWeek`, mapping each `MealSlot` to a list of `DishItem`s or `null` (when that meal is not served), plus an optional `HomeAdvice`. | `DayCard`, `DailyMenu` |
| **`HomeAdvice`** | Optional AI-generated daily home nutrition guidance attached to a `MenuDay` (`headline`, `summary`, `shouldEat`, `avoidOrLess`), advising parents on after-school snacks and dinner balance without repeating school meals or recommending `DislikeRadar` ingredients. | `DinnerTip`, `NutritionNote` |
| **`MealSlot`** | One of the five canonical daily meal periods: `breakfast` (早餐), `morning_snack` (早点), `lunch` (午餐), `afternoon_snack` (午点), `dinner` (晚餐). | `Course`, `Period`, `MealType` |
| **`DishItem`** | A single dish or beverage within a `MealSlot`, carrying `name` (main dish text without parentheticals), `allergyAlt` (substitute dish in brackets, e.g. `番茄炒肉丝`), `note` (school health/efficacy note in brackets, e.g. `抗流感`), and `truncated` (`true` when source image text appears cut off). | `Food`, `Recipe`, `MenuItem` |
| **`MenuDraft`** | A persisted staging record (`menu_drafts` row + `data/drafts/<uuid>.<hash8>.jpg` file, 7-day TTL) produced by AI vision parsing before human review and publishing into a `MenuWeek`. | `TempParse`, `PendingUpload` |
| **`MenuRevision`** | A snapshot of the previous `MenuWeek` payload stored automatically on overwrite, enabling one-click rollback in `/admin`. | `BackupRow`, `HistoryLog` |
| **`TargetResolution`** | The pure-function result of resolving which `MenuDay` and `MenuWeek` to show by default at a given timestamp (`Asia/Shanghai`) and `cutoffHour` (default `16`), including holiday/unpublished fallback status and `canPeekToday` flag. | `DefaultTab`, `AutoDay` |
| **`DislikeRadar`** | Keyword matcher scanning `DishItem.name` and `DishItem.allergyAlt` (never `DishItem.note`) against configured avoidance keywords (e.g. `["菠萝", "凤梨"]`), returning matched keywords for UI & push alerts. | `AllergyFilter`, `Blacklist` |
| **`FamilyPass`** | Optional read-only access gate (`FAMILY_PASSCODE`). Visiting `/?k=<passcode>` sets a 365-day signed `HttpOnly` cookie and strips `?k=` from the URL so family members never type a password while crawlers/strangers are blocked. | `GuestLogin`, `UserAccount` |
| **`PushChannel`** | One of the two supported outbound notification adapters: **`bark`** (iOS native push to multiple device keys) and **`wxpusher`** (WeChat topic broadcast without registering a personal Official Account). | `WebPush`, `Notifier` |
| **`PushDeliveryLog`** | Deduplication record keyed by `(targetDate, channel, triggerType)` ensuring scheduled `18:00` tomorrow-menu previews and Sunday `20:00` missing-menu admin reminders never double-fire across restarts. | `NotificationHistory` |
