# Ontario M1 Trainer v6.4

Тренажёр на русском для Ontario M1. **336 вопросов, 61 знак, 18 уроков.**

[Открыть существующий сайт](https://jimshelia2026.github.io/ontario-m1-trainer/). Модель 20/20/24 — независимое упражнение: это не официальный закрытый банк DriveTest.

- `npm test` — Node, без внешних зависимостей; включая 10 000 сессий.
- `npm run build:data` — обновить классификацию и отчёт из актуального JS.
- `npm run test:browser` — Playwright Python + Chromium (`CHROMIUM_PATH`, по умолчанию /usr/bin/chromium), локальный сервер запускается самим тестом.
- [Отчёт v6.4](V64_RELEASE_REPORT_RU.md).

Старые отчёты и fixtures относятся к своим версиям; актуальная классификация — data/classification.csv.
