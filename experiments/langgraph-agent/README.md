# LangGraph Ask CareQ (experiment)

Experiment, in progress, not deployed; compares a LangGraph version of Ask CareQ with the hand-built agent.

The live app still uses `runAskAgent` (`server/askAgent.ts`). This folder has its own `package.json`; run `npm install` here, then `npm test` (parity tests with fake models, no Gemini calls). Findings and how to run the comparison are in [NOTES.md](NOTES.md).
