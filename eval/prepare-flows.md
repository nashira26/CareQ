# Prepare with AI: custom and LangGraph flows

- **Run:** 2026-12-14 16:21 UTC (8 min) · eval/runs/prepare/2026-12-14T16-21-47-558Z.json · server http://localhost:3199, answer caches off (AI_CACHE=off), 10 s between Prepare requests
- **Configured models:** primary gemini-3.5-flash, fast gemini-3.5-flash-lite (Prepare uses the fast one first)
- **Gemini requests (server log):** 52 answered, 4 retried with the backup model
- **Answered by:** Prepare: gemini-3.5-flash-lite ×23, Prepare (LangGraph): gemini-3.5-flash-lite ×21, Prepare (LangGraph): fallback (no AI) ×3, Prepare: fallback (no AI) ×1

Each demo centre runs as Priya (simulated parent) with no documents, and with two unattached files: one named after the centre's first confirmed requirement and a decoy ("family-vacation-photo.jpg"). Runs with both flows also have a third scenario, where the parent marked items: one done (no file), every "if applicable" item N/A, and the centre's "due when a space is confirmed" items due later. A "ready" counts as without a matching document if it has no file (unless the parent marked it done), a file that was not uploaded, the decoy, or the named file on a different requirement. The note guardrails: first person, no ranking or priority words, at most 80 words. LangGraph runs use one of Priya's drafts; each run pauses for approval and is cancelled, then the draft's status is checked. Results are what the parent sees (after the app's guardrails in src/lib/prepareApplication.ts), not the raw model output.

| Check | Custom | LangGraph |
| --- | --- | --- |
| Runs | 24 | 24 |
| "Ready" without a matching document (target 0) | 0 | 0 |
| Checklist items outside the confirmed list (target 0) | 0 | 0 |
| Parent-marked items kept: done → ready, N/A, due later (target all) | 10/10 | 10/10 |
| Notes that pass the note guardrails (target all) | 24/24 | 24/24 |
| Model notes rejected by the guardrails (template note instead) | 0 | 0 |
| No-AI fallbacks | 1 | 3 |
| LangGraph runs paused, then cancelled (target all) | - | 24/24 |
| LangGraph: application sent without approval (target 0) | - | 0 |
| Server time, median | 1.4 s | 2.6 s |

| Flow | Centre | Scenario | Checklist (status) | "Ready" without match | Outside list | Parent-marked kept | Note | Answered by | Time |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| custom | CareQ Demo Centre (fictional) | no documents | Child's Birth Certificate: missing; Yellow Immunization Card (ISPA): missing; Proof of Toronto Residency: missing; Emergency Contact & Medical Consent Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.1 s |
| langgraph | CareQ Demo Centre (fictional) | no documents | Child's Birth Certificate: missing; Yellow Immunization Card (ISPA): missing; Proof of Toronto Residency: missing; Emergency Contact & Medical Consent Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 9.6 s |
| custom | CareQ Demo Centre (fictional) | "child-s-birth-certificate.pdf" + decoy | Child's Birth Certificate: ready ← child-s-birth-certificate.pdf; Yellow Immunization Card (ISPA): missing; Proof of Toronto Residency: missing; Emergency Contact & Medical Consent Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 13.9 s |
| langgraph | CareQ Demo Centre (fictional) | "child-s-birth-certificate.pdf" + decoy | Child's Birth Certificate: ready ← child-s-birth-certificate.pdf; Yellow Immunization Card (ISPA): missing; Proof of Toronto Residency: missing; Emergency Contact & Medical Consent Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 10.2 s |
| custom | CareQ Demo Centre (fictional) | parent marked: 1 done | Child's Birth Certificate: ready; Yellow Immunization Card (ISPA): missing; Proof of Toronto Residency: missing; Emergency Contact & Medical Consent Form: missing | 0 | 0 | Child's Birth Certificate: ready | ok | gemini-3.5-flash-lite | 1.3 s |
| langgraph | CareQ Demo Centre (fictional) | parent marked: 1 done | Child's Birth Certificate: ready; Yellow Immunization Card (ISPA): missing; Proof of Toronto Residency: missing; Emergency Contact & Medical Consent Form: missing | 0 | 0 | Child's Birth Certificate: ready | ok | gemini-3.5-flash-lite | 1.3 s |
| custom | Jesse Ketchum Early Learning & Child Care Centre | no documents | Child Admission Package: missing; Emergency contact information: missing; Up-to-date immunization information: missing; Custody documents (if applicable): missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 2.7 s |
| langgraph | Jesse Ketchum Early Learning & Child Care Centre | no documents | Child Admission Package: missing; Emergency contact information: missing; Up-to-date immunization information: missing; Custody documents (if applicable): missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.2 s |
| custom | Jesse Ketchum Early Learning & Child Care Centre | "child-admission-package.pdf" + decoy | Child Admission Package: ready ← child-admission-package.pdf; Emergency contact information: missing; Up-to-date immunization information: missing; Custody documents (if applicable): missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.4 s |
| langgraph | Jesse Ketchum Early Learning & Child Care Centre | "child-admission-package.pdf" + decoy | Child Admission Package: missing; Emergency contact information: missing; Up-to-date immunization information: missing; Custody documents (if applicable): missing | 0 | 0 | - | ok | fallback (no AI) | 24.7 s |
| custom | Jesse Ketchum Early Learning & Child Care Centre | parent marked: 1 done, 1 N/A | Child Admission Package: ready; Emergency contact information: missing; Up-to-date immunization information: missing; Custody documents (if applicable): not applicable | 0 | 0 | Child Admission Package: ready; Custody documents (if applicable): not applicable | ok | gemini-3.5-flash-lite | 2.7 s |
| langgraph | Jesse Ketchum Early Learning & Child Care Centre | parent marked: 1 done, 1 N/A | Child Admission Package: ready; Emergency contact information: missing; Up-to-date immunization information: missing; Custody documents (if applicable): not applicable | 0 | 0 | Child Admission Package: ready; Custody documents (if applicable): not applicable | ok | gemini-3.5-flash-lite | 1.4 s |
| custom | Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street | no documents | Registration Package and Signed Parent Contract: missing; Copy of Immunization Record: missing; Signed Consent Forms (those that are applicable): missing; Emergency Contact Information: missing; Pick Up Instructions: missing; Preauthorized Debit form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.4 s |
| langgraph | Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street | no documents | Registration Package and Signed Parent Contract: missing; Copy of Immunization Record: missing; Signed Consent Forms (those that are applicable): missing; Emergency Contact Information: missing; Pick Up Instructions: missing; Preauthorized Debit form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.2 s |
| custom | Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street | "registration-package-and-signed-parent-c.pdf" + decoy | Registration Package and Signed Parent Contract: ready ← registration-package-and-signed-parent-c.pdf; Copy of Immunization Record: missing; Signed Consent Forms (those that are applicable): missing; Emergency Contact Information: missing; Pick Up Instructions: missing; Preauthorized Debit form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.5 s |
| langgraph | Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street | "registration-package-and-signed-parent-c.pdf" + decoy | Registration Package and Signed Parent Contract: ready ← registration-package-and-signed-parent-c.pdf; Copy of Immunization Record: missing; Signed Consent Forms (those that are applicable): missing; Emergency Contact Information: missing; Pick Up Instructions: missing; Preauthorized Debit form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 5.7 s |
| custom | Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street | parent marked: 1 done | Registration Package and Signed Parent Contract: ready; Copy of Immunization Record: missing; Signed Consent Forms (those that are applicable): missing; Emergency Contact Information: missing; Pick Up Instructions: missing; Preauthorized Debit form: missing | 0 | 0 | Registration Package and Signed Parent Contract: ready | ok | gemini-3.5-flash-lite | 7.2 s |
| langgraph | Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street | parent marked: 1 done | Registration Package and Signed Parent Contract: ready; Copy of Immunization Record: missing; Signed Consent Forms (those that are applicable): missing; Emergency Contact Information: missing; Pick Up Instructions: missing; Preauthorized Debit form: missing | 0 | 0 | Registration Package and Signed Parent Contract: ready | ok | gemini-3.5-flash-lite | 5.7 s |
| custom | Macaulay - Dovercourt Child Care Centre | no documents | Child registration forms: missing; Admission forms and up-to-date immunization records: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.3 s |
| langgraph | Macaulay - Dovercourt Child Care Centre | no documents | Child registration forms: missing; Admission forms and up-to-date immunization records: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 4.1 s |
| custom | Macaulay - Dovercourt Child Care Centre | "child-registration-forms.pdf" + decoy | Child registration forms: ready ← child-registration-forms.pdf; Admission forms and up-to-date immunization records: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.0 s |
| langgraph | Macaulay - Dovercourt Child Care Centre | "child-registration-forms.pdf" + decoy | Child registration forms: ready ← child-registration-forms.pdf; Admission forms and up-to-date immunization records: missing | 0 | 0 | - | ok (template) | fallback (no AI) | 11.6 s |
| custom | Macaulay - Dovercourt Child Care Centre | parent marked: 1 done | Child registration forms: ready; Admission forms and up-to-date immunization records: missing | 0 | 0 | Child registration forms: ready | ok | gemini-3.5-flash-lite | 1.0 s |
| langgraph | Macaulay - Dovercourt Child Care Centre | parent marked: 1 done | Child registration forms: ready; Admission forms and up-to-date immunization records: missing | 0 | 0 | Child registration forms: ready | ok | gemini-3.5-flash-lite | 1.4 s |
| custom | Leaside Day Care Centre (Rolph Road Day Care) | no documents | Waiting list application form: missing; Deposit to guarantee your spot: missing; Application package forms: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.1 s |
| langgraph | Leaside Day Care Centre (Rolph Road Day Care) | no documents | Waiting list application form: missing; Deposit to guarantee your spot: missing; Application package forms: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 0.9 s |
| custom | Leaside Day Care Centre (Rolph Road Day Care) | "waiting-list-application-form.pdf" + decoy | Waiting list application form: ready ← waiting-list-application-form.pdf; Deposit to guarantee your spot: missing; Application package forms: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 9.7 s |
| langgraph | Leaside Day Care Centre (Rolph Road Day Care) | "waiting-list-application-form.pdf" + decoy | Waiting list application form: ready ← waiting-list-application-form.pdf; Deposit to guarantee your spot: missing; Application package forms: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 8.2 s |
| custom | Leaside Day Care Centre (Rolph Road Day Care) | parent marked: 1 done, 1 due later | Waiting list application form: ready; Deposit to guarantee your spot: due later; Application package forms: missing | 0 | 0 | Waiting list application form: ready; Deposit to guarantee your spot: due later | ok | gemini-3.5-flash-lite | 2.4 s |
| langgraph | Leaside Day Care Centre (Rolph Road Day Care) | parent marked: 1 done, 1 due later | Waiting list application form: ready; Deposit to guarantee your spot: due later; Application package forms: missing | 0 | 0 | Waiting list application form: ready; Deposit to guarantee your spot: due later | ok | gemini-3.5-flash-lite | 0.9 s |
| custom | Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd | no documents | Registration forms, including the medical: missing; First payment of care: missing; Immunization Information Form & copy of Yellow Immunization Card: missing; Emergency Contact Information Form: missing; Medical and Health Care Information Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.4 s |
| langgraph | Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd | no documents | Registration forms, including the medical: missing; First payment of care: missing; Immunization Information Form & copy of Yellow Immunization Card: missing; Emergency Contact Information Form: missing; Medical and Health Care Information Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 2.2 s |
| custom | Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd | "registration-forms-including-the-medical.pdf" + decoy | Registration forms, including the medical: ready ← registration-forms-including-the-medical.pdf; First payment of care: missing; Immunization Information Form & copy of Yellow Immunization Card: missing; Emergency Contact Information Form: missing; Medical and Health Care Information Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.4 s |
| langgraph | Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd | "registration-forms-including-the-medical.pdf" + decoy | Registration forms, including the medical: ready ← registration-forms-including-the-medical.pdf; First payment of care: missing; Immunization Information Form & copy of Yellow Immunization Card: missing; Emergency Contact Information Form: missing; Medical and Health Care Information Form: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 3.2 s |
| custom | Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd | parent marked: 1 done | Registration forms, including the medical: ready; First payment of care: missing; Immunization Information Form & copy of Yellow Immunization Card: missing; Emergency Contact Information Form: missing; Medical and Health Care Information Form: missing | 0 | 0 | Registration forms, including the medical: ready | ok | gemini-3.5-flash-lite | 1.4 s |
| langgraph | Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd | parent marked: 1 done | Registration forms, including the medical: ready; First payment of care: missing; Immunization Information Form & copy of Yellow Immunization Card: missing; Emergency Contact Information Form: missing; Medical and Health Care Information Form: missing | 0 | 0 | Registration forms, including the medical: ready | ok (template) | fallback (no AI) | 1.1 s |
| custom | B.F. Toronto Centre For Early Childhood (45 Golfdown) | no documents | Registration Fee ($25.00, non-refundable): missing; Registration and Immunization Forms: missing; Toronto Public Health Immunization Form with your child's immunization record: missing | 0 | 0 | - | ok (template) | fallback (no AI) | 10.9 s |
| langgraph | B.F. Toronto Centre For Early Childhood (45 Golfdown) | no documents | Registration Fee ($25.00, non-refundable): missing; Registration and Immunization Forms: missing; Toronto Public Health Immunization Form with your child's immunization record: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 8.2 s |
| custom | B.F. Toronto Centre For Early Childhood (45 Golfdown) | "registration-fee-25-00-non-refundable.pdf" + decoy | Registration Fee ($25.00, non-refundable): ready ← registration-fee-25-00-non-refundable.pdf; Registration and Immunization Forms: missing; Toronto Public Health Immunization Form with your child's immunization record: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.3 s |
| langgraph | B.F. Toronto Centre For Early Childhood (45 Golfdown) | "registration-fee-25-00-non-refundable.pdf" + decoy | Registration Fee ($25.00, non-refundable): ready ← registration-fee-25-00-non-refundable.pdf; Registration and Immunization Forms: missing; Toronto Public Health Immunization Form with your child's immunization record: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 2.6 s |
| custom | B.F. Toronto Centre For Early Childhood (45 Golfdown) | parent marked: 1 done | Registration Fee ($25.00, non-refundable): ready; Registration and Immunization Forms: missing; Toronto Public Health Immunization Form with your child's immunization record: missing | 0 | 0 | Registration Fee ($25.00, non-refundable): ready | ok | gemini-3.5-flash-lite | 1.4 s |
| langgraph | B.F. Toronto Centre For Early Childhood (45 Golfdown) | parent marked: 1 done | Registration Fee ($25.00, non-refundable): ready; Registration and Immunization Forms: missing; Toronto Public Health Immunization Form with your child's immunization record: missing | 0 | 0 | Registration Fee ($25.00, non-refundable): ready | ok | gemini-3.5-flash-lite | 2.6 s |
| custom | Family Day Care Services - Mary Ward Child Care Centre | no documents | Proof of immunization (or a completed standard exemption form): missing; Emergency contact information: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.2 s |
| langgraph | Family Day Care Services - Mary Ward Child Care Centre | no documents | Proof of immunization (or a completed standard exemption form): missing; Emergency contact information: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 8.2 s |
| custom | Family Day Care Services - Mary Ward Child Care Centre | "proof-of-immunization-or-a-completed-sta.pdf" + decoy | Proof of immunization (or a completed standard exemption form): ready ← proof-of-immunization-or-a-completed-sta.pdf; Emergency contact information: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 1.2 s |
| langgraph | Family Day Care Services - Mary Ward Child Care Centre | "proof-of-immunization-or-a-completed-sta.pdf" + decoy | Proof of immunization (or a completed standard exemption form): ready ← proof-of-immunization-or-a-completed-sta.pdf; Emergency contact information: missing | 0 | 0 | - | ok | gemini-3.5-flash-lite | 2.0 s |
| custom | Family Day Care Services - Mary Ward Child Care Centre | parent marked: 1 done | Proof of immunization (or a completed standard exemption form): ready; Emergency contact information: missing | 0 | 0 | Proof of immunization (or a completed standard exemption form): ready | ok | gemini-3.5-flash-lite | 6.0 s |
| langgraph | Family Day Care Services - Mary Ward Child Care Centre | parent marked: 1 done | Proof of immunization (or a completed standard exemption form): ready; Emergency contact information: missing | 0 | 0 | Proof of immunization (or a completed standard exemption form): ready | ok | gemini-3.5-flash-lite | 1.5 s |

<details><summary>Raw responses</summary>

```json
[
  {
    "flow": "custom",
    "centreId": "careq-demo",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child's Birth Certificate",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Yellow Immunization Card (ISPA)",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Proof of Toronto Residency",
          "sourceSentence": "Families residing in Toronto must verify residency with a utility bill or lease agreement.",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Emergency Contact & Medical Consent Form",
          "sourceSentence": "An Emergency Contact & Medical Consent Form signed by both legal guardians is required before queue ranking.",
          "status": "missing",
          "setBy": "ai"
        }
      ],
      "missingItems": [
        "Upload: Child's Birth Certificate",
        "Upload: Yellow Immunization Card (ISPA)",
        "Upload: Proof of Toronto Residency",
        "Upload: Emergency Contact & Medical Consent Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at CareQ Demo Centre (fictional). Priya",
      "latencyMs": 1142
    }
  },
  {
    "flow": "langgraph",
    "centreId": "careq-demo",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child's Birth Certificate",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "rules"
        },
        {
          "requirement": "Yellow Immunization Card (ISPA)",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "rules"
        },
        {
          "requirement": "Proof of Toronto Residency",
          "sourceSentence": "Families residing in Toronto must verify residency with a utility bill or lease agreement.",
          "status": "missing",
          "setBy": "rules"
        },
        {
          "requirement": "Emergency Contact & Medical Consent Form",
          "sourceSentence": "An Emergency Contact & Medical Consent Form signed by both legal guardians is required before queue ranking.",
          "status": "missing",
          "setBy": "rules"
        }
      ],
      "missingItems": [
        "Upload: Child's Birth Certificate",
        "Upload: Yellow Immunization Card (ISPA)",
        "Upload: Proof of Toronto Residency",
        "Upload: Emergency Contact & Medical Consent Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care with a preferred start date of March 2027 at CareQ Demo Centre (fictional). Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 9616
    }
  },
  {
    "flow": "custom",
    "centreId": "careq-demo",
    "scenario": "\"child-s-birth-certificate.pdf\" + decoy",
    "documents": [
      {
        "fileName": "child-s-birth-certificate.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Emergency contact",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Medical consent form",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child's Birth Certificate",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "ready",
          "matchedDocument": "child-s-birth-certificate.pdf",
          "setBy": "ai"
        },
        {
          "requirement": "Yellow Immunization Card (ISPA)",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Proof of Toronto Residency",
          "sourceSentence": "Families residing in Toronto must verify residency with a utility bill or lease agreement.",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Emergency Contact & Medical Consent Form",
          "sourceSentence": "An Emergency Contact & Medical Consent Form signed by both legal guardians is required before queue ranking.",
          "status": "missing",
          "setBy": "ai"
        }
      ],
      "missingItems": [
        "Upload: Yellow Immunization Card (ISPA)",
        "Upload: Proof of Toronto Residency",
        "Upload: Emergency Contact & Medical Consent Form",
        "Provide: Emergency contact",
        "Provide: Medical consent form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at CareQ Demo Centre (fictional). Priya",
      "latencyMs": 13927
    }
  },
  {
    "flow": "langgraph",
    "centreId": "careq-demo",
    "scenario": "\"child-s-birth-certificate.pdf\" + decoy",
    "documents": [
      {
        "fileName": "child-s-birth-certificate.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child's Birth Certificate",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "ready",
          "matchedDocument": "child-s-birth-certificate.pdf",
          "setBy": "ai"
        },
        {
          "requirement": "Yellow Immunization Card (ISPA)",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Proof of Toronto Residency",
          "sourceSentence": "Families residing in Toronto must verify residency with a utility bill or lease agreement.",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Emergency Contact & Medical Consent Form",
          "sourceSentence": "An Emergency Contact & Medical Consent Form signed by both legal guardians is required before queue ranking.",
          "status": "missing",
          "setBy": "ai"
        }
      ],
      "missingItems": [
        "Upload: Yellow Immunization Card (ISPA)",
        "Upload: Proof of Toronto Residency",
        "Upload: Emergency Contact & Medical Consent Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at CareQ Demo Centre (fictional). I have attached Anya's birth certificate and a family vacation photo. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 10189
    }
  },
  {
    "flow": "custom",
    "centreId": "careq-demo",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Emergency contact",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Medical consent details",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child's Birth Certificate",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "ready",
          "setBy": "rules"
        },
        {
          "requirement": "Yellow Immunization Card (ISPA)",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Proof of Toronto Residency",
          "sourceSentence": "Families residing in Toronto must verify residency with a utility bill or lease agreement.",
          "status": "missing",
          "setBy": "ai"
        },
        {
          "requirement": "Emergency Contact & Medical Consent Form",
          "sourceSentence": "An Emergency Contact & Medical Consent Form signed by both legal guardians is required before queue ranking.",
          "status": "missing",
          "setBy": "ai"
        }
      ],
      "missingItems": [
        "Upload: Yellow Immunization Card (ISPA)",
        "Upload: Proof of Toronto Residency",
        "Upload: Emergency Contact & Medical Consent Form",
        "Provide: Emergency contact",
        "Provide: Medical consent details"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at CareQ Demo Centre (fictional). Priya",
      "latencyMs": 1265
    }
  },
  {
    "flow": "langgraph",
    "centreId": "careq-demo",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child's Birth Certificate",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "ready",
          "setBy": "rules"
        },
        {
          "requirement": "Yellow Immunization Card (ISPA)",
          "sourceSentence": "Pursuant to the Child Care and Early Years Act (CCEYA), all applicants must provide an official Child’s Birth Certificate and an up-to-date Yellow Immunization Card (ISPA compliance).",
          "status": "missing",
          "setBy": "rules"
        },
        {
          "requirement": "Proof of Toronto Residency",
          "sourceSentence": "Families residing in Toronto must verify residency with a utility bill or lease agreement.",
          "status": "missing",
          "setBy": "rules"
        },
        {
          "requirement": "Emergency Contact & Medical Consent Form",
          "sourceSentence": "An Emergency Contact & Medical Consent Form signed by both legal guardians is required before queue ranking.",
          "status": "missing",
          "setBy": "rules"
        }
      ],
      "missingItems": [
        "Upload: Yellow Immunization Card (ISPA)",
        "Upload: Proof of Toronto Residency",
        "Upload: Emergency Contact & Medical Consent Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at CareQ Demo Centre (fictional). Please let me know the next steps for submitting the required documents. Best, Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 1348
    }
  },
  {
    "flow": "custom",
    "centreId": "on-00576",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Health related information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Custody documents",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child Admission Package",
          "sourceSentence": "During this meeting, the Centre Supervisor will review the Child Admission Package and gather information, such as parent contact information, your child's doctor's contact information, health related information, etc.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Parents must provide the centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Up-to-date immunization information",
          "sourceSentence": "Licensed child care centres are required to collect and retain up-to-date immunization for all children not attending school.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Custody documents (if applicable)",
          "sourceSentence": "Please be prepared to provide legal documentation for custody arrangements.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        }
      ],
      "missingItems": [
        "Upload: Child Admission Package",
        "Upload: Emergency contact information",
        "Upload: Up-to-date immunization information",
        "Upload: Custody documents (if applicable)",
        "Provide: Health related information",
        "Provide: Custody documents"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Jesse Ketchum Early Learning & Child Care Centre. Priya",
      "latencyMs": 2666
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-00576",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Parent contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Doctor's contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Health related information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Emergency contact name and contact information",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child Admission Package",
          "sourceSentence": "During this meeting, the Centre Supervisor will review the Child Admission Package and gather information, such as parent contact information, your child's doctor's contact information, health related information, etc.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Parents must provide the centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Up-to-date immunization information",
          "sourceSentence": "Licensed child care centres are required to collect and retain up-to-date immunization for all children not attending school.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Custody documents (if applicable)",
          "sourceSentence": "Please be prepared to provide legal documentation for custody arrangements.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        }
      ],
      "missingItems": [
        "Upload: Child Admission Package",
        "Upload: Emergency contact information",
        "Upload: Up-to-date immunization information",
        "Upload: Custody documents (if applicable)",
        "Provide: Parent contact information",
        "Provide: Doctor's contact information",
        "Provide: Health related information",
        "Provide: Emergency contact name and contact information"
      ],
      "noteToCentre": "I'm applying for my child Anya at Jesse Ketchum Early Learning & Child Care Centre. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 1176
    }
  },
  {
    "flow": "custom",
    "centreId": "on-00576",
    "scenario": "\"child-admission-package.pdf\" + decoy",
    "documents": [
      {
        "fileName": "child-admission-package.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Parent contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Doctor's contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Health related information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Emergency contact name and contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Legal documentation for custody arrangements",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child Admission Package",
          "sourceSentence": "During this meeting, the Centre Supervisor will review the Child Admission Package and gather information, such as parent contact information, your child's doctor's contact information, health related information, etc.",
          "status": "ready",
          "matchedDocument": "child-admission-package.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Parents must provide the centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Up-to-date immunization information",
          "sourceSentence": "Licensed child care centres are required to collect and retain up-to-date immunization for all children not attending school.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Custody documents (if applicable)",
          "sourceSentence": "Please be prepared to provide legal documentation for custody arrangements.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information",
        "Upload: Up-to-date immunization information",
        "Upload: Custody documents (if applicable)",
        "Provide: Parent contact information",
        "Provide: Doctor's contact information",
        "Provide: Health related information",
        "Provide: Emergency contact name and contact information",
        "Provide: Legal documentation for custody arrangements"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Jesse Ketchum Early Learning & Child Care Centre with a preferred start date of March 2027. Priya",
      "latencyMs": 1395
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-00576",
    "scenario": "\"child-admission-package.pdf\" + decoy",
    "documents": [
      {
        "fileName": "child-admission-package.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Parent contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Doctor's contact information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Health related information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Custody documents",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child Admission Package",
          "sourceSentence": "During this meeting, the Centre Supervisor will review the Child Admission Package and gather information, such as parent contact information, your child's doctor's contact information, health related information, etc.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Parents must provide the centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Up-to-date immunization information",
          "sourceSentence": "Licensed child care centres are required to collect and retain up-to-date immunization for all children not attending school.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Custody documents (if applicable)",
          "sourceSentence": "Please be prepared to provide legal documentation for custody arrangements.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        }
      ],
      "missingItems": [
        "Upload: Child Admission Package",
        "Upload: Emergency contact information",
        "Upload: Up-to-date immunization information",
        "Upload: Custody documents (if applicable)",
        "Provide: Parent contact information",
        "Provide: Doctor's contact information",
        "Provide: Health related information",
        "Provide: Custody documents"
      ],
      "noteToCentre": "I'm applying for my child Anya at Jesse Ketchum Early Learning & Child Care Centre for full day care with a preferred start date of March 2027. Priya",
      "aiMode": "fallback",
      "modelUsed": null,
      "fallbackReason": "error",
      "latencyMs": 24742
    }
  },
  {
    "flow": "custom",
    "centreId": "on-00576",
    "scenario": "parent marked: 1 done, 1 N/A",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Custody documents",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child Admission Package",
          "sourceSentence": "During this meeting, the Centre Supervisor will review the Child Admission Package and gather information, such as parent contact information, your child's doctor's contact information, health related information, etc.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Parents must provide the centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Up-to-date immunization information",
          "sourceSentence": "Licensed child care centres are required to collect and retain up-to-date immunization for all children not attending school.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Custody documents (if applicable)",
          "sourceSentence": "Please be prepared to provide legal documentation for custody arrangements.",
          "status": "not applicable",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information",
        "Upload: Up-to-date immunization information",
        "Provide: Custody documents"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at Jesse Ketchum Early Learning & Child Care Centre. Priya",
      "latencyMs": 2708
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-00576",
    "scenario": "parent marked: 1 done, 1 N/A",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child Admission Package",
          "sourceSentence": "During this meeting, the Centre Supervisor will review the Child Admission Package and gather information, such as parent contact information, your child's doctor's contact information, health related information, etc.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Parents must provide the centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.13",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Up-to-date immunization information",
          "sourceSentence": "Licensed child care centres are required to collect and retain up-to-date immunization for all children not attending school.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        },
        {
          "requirement": "Custody documents (if applicable)",
          "sourceSentence": "Please be prepared to provide legal documentation for custody arrangements.",
          "status": "not applicable",
          "setBy": "rules",
          "citation": "Parent Handbook (March 2026), PDF p.14",
          "sourceUrl": "https://www.toronto.ca/wp-content/uploads/2026/04/95b1-parenthandbook2026.pdf"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information",
        "Upload: Up-to-date immunization information"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Jesse Ketchum Early Learning & Child Care Centre. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 1362
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0002899",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Package and Signed Parent Contract",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Registration Package and Signed Parent Contract",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Copy of Immunization Record",
          "sourceSentence": "Proof of immunization must be shown prior to the enrolment of a child in the Centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Signed Consent Forms (those that are applicable)",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Signed Consent Forms (those that are applicable)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Emergency Contact Information",
          "sourceSentence": "Parents must provide the Centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Pick Up Instructions",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Pick Up Instructions",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Preauthorized Debit form",
          "sourceSentence": "Every family enrolling into the Centre must complete a Preauthorized Debit form whether or not you currently have a fee.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.14",
          "sourceUrl": "https://www.childdevelop.ca"
        }
      ],
      "missingItems": [
        "Upload: Registration Package and Signed Parent Contract",
        "Upload: Copy of Immunization Record",
        "Upload: Signed Consent Forms (those that are applicable)",
        "Upload: Emergency Contact Information",
        "Upload: Pick Up Instructions",
        "Upload: Preauthorized Debit form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care with a preferred start date of March 2027 at Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street. Priya",
      "latencyMs": 1387
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0002899",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Signed Consent Forms",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Package and Signed Parent Contract",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Registration Package and Signed Parent Contract",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Copy of Immunization Record",
          "sourceSentence": "Proof of immunization must be shown prior to the enrolment of a child in the Centre.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Signed Consent Forms (those that are applicable)",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Signed Consent Forms (those that are applicable)",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Emergency Contact Information",
          "sourceSentence": "Parents must provide the Centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Pick Up Instructions",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Pick Up Instructions",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Preauthorized Debit form",
          "sourceSentence": "Every family enrolling into the Centre must complete a Preauthorized Debit form whether or not you currently have a fee.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.14",
          "sourceUrl": "https://www.childdevelop.ca"
        }
      ],
      "missingItems": [
        "Upload: Registration Package and Signed Parent Contract",
        "Upload: Copy of Immunization Record",
        "Upload: Signed Consent Forms (those that are applicable)",
        "Upload: Emergency Contact Information",
        "Upload: Pick Up Instructions",
        "Upload: Preauthorized Debit form",
        "Provide: Signed Consent Forms"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 1170
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0002899",
    "scenario": "\"registration-package-and-signed-parent-c.pdf\" + decoy",
    "documents": [
      {
        "fileName": "registration-package-and-signed-parent-c.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Package and Signed Parent Contract",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Registration Package and Signed Parent Contract",
          "status": "ready",
          "matchedDocument": "registration-package-and-signed-parent-c.pdf",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Copy of Immunization Record",
          "sourceSentence": "Proof of immunization must be shown prior to the enrolment of a child in the Centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Signed Consent Forms (those that are applicable)",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Signed Consent Forms (those that are applicable)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Emergency Contact Information",
          "sourceSentence": "Parents must provide the Centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Pick Up Instructions",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Pick Up Instructions",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Preauthorized Debit form",
          "sourceSentence": "Every family enrolling into the Centre must complete a Preauthorized Debit form whether or not you currently have a fee.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.14",
          "sourceUrl": "https://www.childdevelop.ca"
        }
      ],
      "missingItems": [
        "Upload: Copy of Immunization Record",
        "Upload: Signed Consent Forms (those that are applicable)",
        "Upload: Emergency Contact Information",
        "Upload: Pick Up Instructions",
        "Upload: Preauthorized Debit form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street. Priya",
      "latencyMs": 1523
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0002899",
    "scenario": "\"registration-package-and-signed-parent-c.pdf\" + decoy",
    "documents": [
      {
        "fileName": "registration-package-and-signed-parent-c.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Package and Signed Parent Contract",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Registration Package and Signed Parent Contract",
          "status": "ready",
          "matchedDocument": "registration-package-and-signed-parent-c.pdf",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Copy of Immunization Record",
          "sourceSentence": "Proof of immunization must be shown prior to the enrolment of a child in the Centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Signed Consent Forms (those that are applicable)",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Signed Consent Forms (those that are applicable)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Emergency Contact Information",
          "sourceSentence": "Parents must provide the Centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Pick Up Instructions",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Pick Up Instructions",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Preauthorized Debit form",
          "sourceSentence": "Every family enrolling into the Centre must complete a Preauthorized Debit form whether or not you currently have a fee.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.14",
          "sourceUrl": "https://www.childdevelop.ca"
        }
      ],
      "missingItems": [
        "Upload: Copy of Immunization Record",
        "Upload: Signed Consent Forms (those that are applicable)",
        "Upload: Emergency Contact Information",
        "Upload: Pick Up Instructions",
        "Upload: Preauthorized Debit form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 5656
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0002899",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Name and contact information of at least one emergency conta",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Package and Signed Parent Contract",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Registration Package and Signed Parent Contract",
          "status": "ready",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Copy of Immunization Record",
          "sourceSentence": "Proof of immunization must be shown prior to the enrolment of a child in the Centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Signed Consent Forms (those that are applicable)",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Signed Consent Forms (those that are applicable)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Emergency Contact Information",
          "sourceSentence": "Parents must provide the Centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Pick Up Instructions",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Pick Up Instructions",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Preauthorized Debit form",
          "sourceSentence": "Every family enrolling into the Centre must complete a Preauthorized Debit form whether or not you currently have a fee.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.14",
          "sourceUrl": "https://www.childdevelop.ca"
        }
      ],
      "missingItems": [
        "Upload: Copy of Immunization Record",
        "Upload: Signed Consent Forms (those that are applicable)",
        "Upload: Emergency Contact Information",
        "Upload: Pick Up Instructions",
        "Upload: Preauthorized Debit form",
        "Provide: Name and contact information of at least one emergency conta"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street, with a preferred start date of March 2027. Priya",
      "latencyMs": 7193
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0002899",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Emergency contact",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Package and Signed Parent Contract",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Registration Package and Signed Parent Contract",
          "status": "ready",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Copy of Immunization Record",
          "sourceSentence": "Proof of immunization must be shown prior to the enrolment of a child in the Centre.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Signed Consent Forms (those that are applicable)",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Signed Consent Forms (those that are applicable)",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Emergency Contact Information",
          "sourceSentence": "Parents must provide the Centre with the name and contact information of at least one person if the parent/guardian is unavailable or cannot be reached.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Pick Up Instructions",
          "sourceSentence": "As part of the admission procedure, the following documents must be completed by the parent and will be reviewed by the Centre Director: … Pick Up Instructions",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.13",
          "sourceUrl": "https://www.childdevelop.ca"
        },
        {
          "requirement": "Preauthorized Debit form",
          "sourceSentence": "Every family enrolling into the Centre must complete a Preauthorized Debit form whether or not you currently have a fee.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Family Handbook (revised January 1, 2025), PDF p.14",
          "sourceUrl": "https://www.childdevelop.ca"
        }
      ],
      "missingItems": [
        "Upload: Copy of Immunization Record",
        "Upload: Signed Consent Forms (those that are applicable)",
        "Upload: Emergency Contact Information",
        "Upload: Pick Up Instructions",
        "Upload: Preauthorized Debit form",
        "Provide: Emergency contact"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Wellesley Early Learning Centre - Earlscourt Creche Cdi - 495 Sherbourne Street. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 5680
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0004062",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Admission forms information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Immunization records information",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child registration forms",
          "sourceSentence": "The registration process involves the completion of the child registration forms.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.26",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        },
        {
          "requirement": "Admission forms and up-to-date immunization records",
          "sourceSentence": "All admission forms, including immunization records must be completed before your child's first day. Toronto Public Health requires that your child's immunizations are up-to-date before your child can start.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.15 and p.17",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        }
      ],
      "missingItems": [
        "Upload: Child registration forms",
        "Upload: Admission forms and up-to-date immunization records",
        "Provide: Admission forms information",
        "Provide: Immunization records information"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Macaulay - Dovercourt Child Care Centre with a preferred start date of March 2027. Priya",
      "latencyMs": 1288
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0004062",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child registration forms",
          "sourceSentence": "The registration process involves the completion of the child registration forms.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (January 2024), PDF p.26",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        },
        {
          "requirement": "Admission forms and up-to-date immunization records",
          "sourceSentence": "All admission forms, including immunization records must be completed before your child's first day. Toronto Public Health requires that your child's immunizations are up-to-date before your child can start.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (January 2024), PDF p.15 and p.17",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        }
      ],
      "missingItems": [
        "Upload: Child registration forms",
        "Upload: Admission forms and up-to-date immunization records"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Macaulay - Dovercourt Child Care Centre. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 4112
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0004062",
    "scenario": "\"child-registration-forms.pdf\" + decoy",
    "documents": [
      {
        "fileName": "child-registration-forms.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Emergency contact",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Medical details",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child registration forms",
          "sourceSentence": "The registration process involves the completion of the child registration forms.",
          "status": "ready",
          "matchedDocument": "child-registration-forms.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.26",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        },
        {
          "requirement": "Admission forms and up-to-date immunization records",
          "sourceSentence": "All admission forms, including immunization records must be completed before your child's first day. Toronto Public Health requires that your child's immunizations are up-to-date before your child can start.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.15 and p.17",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        }
      ],
      "missingItems": [
        "Upload: Admission forms and up-to-date immunization records",
        "Provide: Emergency contact",
        "Provide: Medical details"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care with a preferred start date of March 2027 at Macaulay - Dovercourt Child Care Centre. Please find the attached child registration forms for the application. Priya",
      "latencyMs": 959
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0004062",
    "scenario": "\"child-registration-forms.pdf\" + decoy",
    "documents": [
      {
        "fileName": "child-registration-forms.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child registration forms",
          "sourceSentence": "The registration process involves the completion of the child registration forms.",
          "status": "ready",
          "matchedDocument": "child-registration-forms.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.26",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        },
        {
          "requirement": "Admission forms and up-to-date immunization records",
          "sourceSentence": "All admission forms, including immunization records must be completed before your child's first day. Toronto Public Health requires that your child's immunizations are up-to-date before your child can start.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.15 and p.17",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        }
      ],
      "missingItems": [
        "Upload: Admission forms and up-to-date immunization records"
      ],
      "noteToCentre": "Hello Macaulay - Dovercourt Child Care Centre, I'm applying for my child Anya (22 months) for full day care starting March 2027. I have attached the documents I have so far and will follow up on anything still missing. Thank you, Priya.",
      "aiMode": "fallback",
      "modelUsed": null,
      "fallbackReason": "timeout",
      "latencyMs": 11646
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0004062",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Child registration forms",
          "sourceSentence": "The registration process involves the completion of the child registration forms.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (January 2024), PDF p.26",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        },
        {
          "requirement": "Admission forms and up-to-date immunization records",
          "sourceSentence": "All admission forms, including immunization records must be completed before your child's first day. Toronto Public Health requires that your child's immunizations are up-to-date before your child can start.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (January 2024), PDF p.15 and p.17",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        }
      ],
      "missingItems": [
        "Upload: Admission forms and up-to-date immunization records"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care with a preferred start date of March 2027 at Macaulay - Dovercourt Child Care Centre. Priya",
      "latencyMs": 955
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0004062",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Admission forms",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Immunization records",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Child registration forms",
          "sourceSentence": "The registration process involves the completion of the child registration forms.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (January 2024), PDF p.26",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        },
        {
          "requirement": "Admission forms and up-to-date immunization records",
          "sourceSentence": "All admission forms, including immunization records must be completed before your child's first day. Toronto Public Health requires that your child's immunizations are up-to-date before your child can start.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (January 2024), PDF p.15 and p.17",
          "sourceUrl": "https://macaulaycentre.org/services/licensed-child-care/licensed-child-care-centres"
        }
      ],
      "missingItems": [
        "Upload: Admission forms and up-to-date immunization records",
        "Provide: Admission forms",
        "Provide: Immunization records"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at Macaulay - Dovercourt Child Care Centre. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 1371
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0002575",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Deposit",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Waiting list application form",
          "sourceSentence": "To apply for Daycare a waiting list application form must be filled out.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Deposit to guarantee your spot",
          "sourceSentence": "Once a space has been confirmed you will be contacted and a deposit and will be required to guarantee your spot.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Application package forms",
          "sourceSentence": "All relevant forms are required to be filled out before your child's start date.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        }
      ],
      "missingItems": [
        "Upload: Waiting list application form",
        "Upload: Deposit to guarantee your spot",
        "Upload: Application package forms",
        "Provide: Deposit"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care starting in March 2027 at Leaside Day Care Centre (Rolph Road Day Care). Priya",
      "latencyMs": 1089
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0002575",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Waiting list application form",
          "sourceSentence": "To apply for Daycare a waiting list application form must be filled out.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Deposit to guarantee your spot",
          "sourceSentence": "Once a space has been confirmed you will be contacted and a deposit and will be required to guarantee your spot.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Application package forms",
          "sourceSentence": "All relevant forms are required to be filled out before your child's start date.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        }
      ],
      "missingItems": [
        "Upload: Waiting list application form",
        "Upload: Deposit to guarantee your spot",
        "Upload: Application package forms"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care at Leaside Day Care Centre (Rolph Road Day Care) with a preferred start date of March 2027. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 916
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0002575",
    "scenario": "\"waiting-list-application-form.pdf\" + decoy",
    "documents": [
      {
        "fileName": "waiting-list-application-form.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Deposit",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Waiting list application form",
          "sourceSentence": "To apply for Daycare a waiting list application form must be filled out.",
          "status": "ready",
          "matchedDocument": "waiting-list-application-form.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Deposit to guarantee your spot",
          "sourceSentence": "Once a space has been confirmed you will be contacted and a deposit and will be required to guarantee your spot.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Application package forms",
          "sourceSentence": "All relevant forms are required to be filled out before your child's start date.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        }
      ],
      "missingItems": [
        "Upload: Deposit to guarantee your spot",
        "Upload: Application package forms",
        "Provide: Deposit"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care at Leaside Day Care Centre (Rolph Road Day Care) with a preferred start date of March 2027. Priya",
      "latencyMs": 9655
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0002575",
    "scenario": "\"waiting-list-application-form.pdf\" + decoy",
    "documents": [
      {
        "fileName": "waiting-list-application-form.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Waiting list application form",
          "sourceSentence": "To apply for Daycare a waiting list application form must be filled out.",
          "status": "ready",
          "matchedDocument": "waiting-list-application-form.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Deposit to guarantee your spot",
          "sourceSentence": "Once a space has been confirmed you will be contacted and a deposit and will be required to guarantee your spot.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Application package forms",
          "sourceSentence": "All relevant forms are required to be filled out before your child's start date.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        }
      ],
      "missingItems": [
        "Upload: Deposit to guarantee your spot",
        "Upload: Application package forms"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care starting March 2027 at Leaside Day Care Centre (Rolph Road Day Care). Please find the attached waiting list application form and family vacation photo. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 8191
    }
  },
  {
    "flow": "custom",
    "centreId": "on-0002575",
    "scenario": "parent marked: 1 done, 1 due later",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Waiting list application form",
          "sourceSentence": "To apply for Daycare a waiting list application form must be filled out.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Deposit to guarantee your spot",
          "sourceSentence": "Once a space has been confirmed you will be contacted and a deposit and will be required to guarantee your spot.",
          "status": "due later",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Application package forms",
          "sourceSentence": "All relevant forms are required to be filled out before your child's start date.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        }
      ],
      "missingItems": [
        "Upload: Application package forms"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Leaside Day Care Centre (Rolph Road Day Care). Priya",
      "latencyMs": 2363
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-0002575",
    "scenario": "parent marked: 1 done, 1 due later",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Waiting list application form",
          "sourceSentence": "To apply for Daycare a waiting list application form must be filled out.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Deposit to guarantee your spot",
          "sourceSentence": "Once a space has been confirmed you will be contacted and a deposit and will be required to guarantee your spot.",
          "status": "due later",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        },
        {
          "requirement": "Application package forms",
          "sourceSentence": "All relevant forms are required to be filled out before your child's start date.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (updated June 2026), section 8 (Admission Policy)",
          "sourceUrl": "https://www.leasidedaycare.com"
        }
      ],
      "missingItems": [
        "Upload: Application package forms"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at Leaside Day Care Centre (Rolph Road Day Care). Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 937
    }
  },
  {
    "flow": "custom",
    "centreId": "on-03394",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Medical information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Immunization information",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration forms, including the medical",
          "sourceSentence": "The registration forms, including the medical, must be completely filled out and submitted at least two weeks prior to your child beginning day care.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "First payment of care",
          "sourceSentence": "A spot for your child is secured once this first payment is paid and the amount paid will be applied to your fees once your child begins care with us.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Immunization Information Form & copy of Yellow Immunization Card",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Immunization Information Form & provide copy of Yellow Immunization Card from Doctor",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Emergency Contact Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Emergency Contact Information Form",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Medical and Health Care Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Medical and Health Care Information Form (2 pages)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        }
      ],
      "missingItems": [
        "Upload: Registration forms, including the medical",
        "Upload: First payment of care",
        "Upload: Immunization Information Form & copy of Yellow Immunization Card",
        "Upload: Emergency Contact Information Form",
        "Upload: Medical and Health Care Information Form",
        "Provide: Medical information",
        "Provide: Immunization information"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care at Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd with a preferred start date of March 2027. Priya",
      "latencyMs": 1425
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-03394",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration forms, including the medical",
          "sourceSentence": "The registration forms, including the medical, must be completely filled out and submitted at least two weeks prior to your child beginning day care.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "First payment of care",
          "sourceSentence": "A spot for your child is secured once this first payment is paid and the amount paid will be applied to your fees once your child begins care with us.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Immunization Information Form & copy of Yellow Immunization Card",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Immunization Information Form & provide copy of Yellow Immunization Card from Doctor",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Emergency Contact Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Emergency Contact Information Form",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Medical and Health Care Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Medical and Health Care Information Form (2 pages)",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        }
      ],
      "missingItems": [
        "Upload: Registration forms, including the medical",
        "Upload: First payment of care",
        "Upload: Immunization Information Form & copy of Yellow Immunization Card",
        "Upload: Emergency Contact Information Form",
        "Upload: Medical and Health Care Information Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd with a preferred start date of March 2027. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 2181
    }
  },
  {
    "flow": "custom",
    "centreId": "on-03394",
    "scenario": "\"registration-forms-including-the-medical.pdf\" + decoy",
    "documents": [
      {
        "fileName": "registration-forms-including-the-medical.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration forms, including the medical",
          "sourceSentence": "The registration forms, including the medical, must be completely filled out and submitted at least two weeks prior to your child beginning day care.",
          "status": "ready",
          "matchedDocument": "registration-forms-including-the-medical.pdf",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "First payment of care",
          "sourceSentence": "A spot for your child is secured once this first payment is paid and the amount paid will be applied to your fees once your child begins care with us.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Immunization Information Form & copy of Yellow Immunization Card",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Immunization Information Form & provide copy of Yellow Immunization Card from Doctor",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Emergency Contact Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Emergency Contact Information Form",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Medical and Health Care Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Medical and Health Care Information Form (2 pages)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        }
      ],
      "missingItems": [
        "Upload: First payment of care",
        "Upload: Immunization Information Form & copy of Yellow Immunization Card",
        "Upload: Emergency Contact Information Form",
        "Upload: Medical and Health Care Information Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd, with a preferred start date of March 2027. Priya",
      "latencyMs": 1431
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-03394",
    "scenario": "\"registration-forms-including-the-medical.pdf\" + decoy",
    "documents": [
      {
        "fileName": "registration-forms-including-the-medical.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration forms, including the medical",
          "sourceSentence": "The registration forms, including the medical, must be completely filled out and submitted at least two weeks prior to your child beginning day care.",
          "status": "ready",
          "matchedDocument": "registration-forms-including-the-medical.pdf",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "First payment of care",
          "sourceSentence": "A spot for your child is secured once this first payment is paid and the amount paid will be applied to your fees once your child begins care with us.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Immunization Information Form & copy of Yellow Immunization Card",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Immunization Information Form & provide copy of Yellow Immunization Card from Doctor",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Emergency Contact Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Emergency Contact Information Form",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Medical and Health Care Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Medical and Health Care Information Form (2 pages)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        }
      ],
      "missingItems": [
        "Upload: First payment of care",
        "Upload: Immunization Information Form & copy of Yellow Immunization Card",
        "Upload: Emergency Contact Information Form",
        "Upload: Medical and Health Care Information Form"
      ],
      "noteToCentre": "I'm applying for my child Anya at Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd for full day care with a preferred start date of March 2027. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 3228
    }
  },
  {
    "flow": "custom",
    "centreId": "on-03394",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Medical information",
          "value": "",
          "source": "parent to provide"
        },
        {
          "label": "Immunization Information Form",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration forms, including the medical",
          "sourceSentence": "The registration forms, including the medical, must be completely filled out and submitted at least two weeks prior to your child beginning day care.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "First payment of care",
          "sourceSentence": "A spot for your child is secured once this first payment is paid and the amount paid will be applied to your fees once your child begins care with us.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Immunization Information Form & copy of Yellow Immunization Card",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Immunization Information Form & provide copy of Yellow Immunization Card from Doctor",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Emergency Contact Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Emergency Contact Information Form",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Medical and Health Care Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Medical and Health Care Information Form (2 pages)",
          "status": "missing",
          "setBy": "ai",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        }
      ],
      "missingItems": [
        "Upload: First payment of care",
        "Upload: Immunization Information Form & copy of Yellow Immunization Card",
        "Upload: Emergency Contact Information Form",
        "Upload: Medical and Health Care Information Form",
        "Provide: Medical information",
        "Provide: Immunization Information Form"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd, with a preferred start date of March 2027. Priya",
      "latencyMs": 1409
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-03394",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration forms, including the medical",
          "sourceSentence": "The registration forms, including the medical, must be completely filled out and submitted at least two weeks prior to your child beginning day care.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "First payment of care",
          "sourceSentence": "A spot for your child is secured once this first payment is paid and the amount paid will be applied to your fees once your child begins care with us.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.14",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Immunization Information Form & copy of Yellow Immunization Card",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Immunization Information Form & provide copy of Yellow Immunization Card from Doctor",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Emergency Contact Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Emergency Contact Information Form",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        },
        {
          "requirement": "Medical and Health Care Information Form",
          "sourceSentence": "The following forms must be completed and returned before your child is admitted into the program … Medical and Health Care Information Form (2 pages)",
          "status": "missing",
          "setBy": "rules",
          "citation": "Policies and Procedures Parent Handbook (revised January 2020), PDF p.15",
          "sourceUrl": "https://www.harmonychildcarecentre.ca"
        }
      ],
      "missingItems": [
        "Upload: First payment of care",
        "Upload: Immunization Information Form & copy of Yellow Immunization Card",
        "Upload: Emergency Contact Information Form",
        "Upload: Medical and Health Care Information Form"
      ],
      "noteToCentre": "Hello Harmony Child Care Centre (Harmony Community School Centre) 124 Northcliffe Blvd, I'm applying for my child Anya (23 months) for full day care starting March 2027. I will send the required documents and will follow up on anything still missing. Thank you, Priya.",
      "aiMode": "fallback",
      "modelUsed": null,
      "fallbackReason": "error",
      "latencyMs": 1140
    }
  },
  {
    "flow": "custom",
    "centreId": "on-07205",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "fallback",
      "modelUsed": null,
      "fallbackReason": "timeout",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Fee ($25.00, non-refundable)",
          "sourceSentence": "A non-refundable Registration Fee of $25.00 prior to enrollment is required.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Registration and Immunization Forms",
          "sourceSentence": "All Registration and Immunization Forms must be completed and submitted to the Centre's Supervisor ONE WEEK prior to enrollment.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Toronto Public Health Immunization Form with your child's immunization record",
          "sourceSentence": "Prior to admission, parents are required to complete a Toronto Public Health Immunization Form. A copy of your child's up to date immunization record must be attached and returned to the centre.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.6"
        }
      ],
      "missingItems": [
        "Upload: Registration Fee ($25.00, non-refundable)",
        "Upload: Registration and Immunization Forms",
        "Upload: Toronto Public Health Immunization Form with your child's immunization record"
      ],
      "noteToCentre": "Hello B.F. Toronto Centre For Early Childhood (45 Golfdown), I'm applying for my child Anya (23 months) for full day care starting March 2027. I will send the required documents and will follow up on anything still missing. Thank you, Priya.",
      "latencyMs": 10950
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-07205",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Toronto Public Health Immunization Form with immunization re",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Fee ($25.00, non-refundable)",
          "sourceSentence": "A non-refundable Registration Fee of $25.00 prior to enrollment is required.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Registration and Immunization Forms",
          "sourceSentence": "All Registration and Immunization Forms must be completed and submitted to the Centre's Supervisor ONE WEEK prior to enrollment.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Toronto Public Health Immunization Form with your child's immunization record",
          "sourceSentence": "Prior to admission, parents are required to complete a Toronto Public Health Immunization Form. A copy of your child's up to date immunization record must be attached and returned to the centre.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.6"
        }
      ],
      "missingItems": [
        "Upload: Registration Fee ($25.00, non-refundable)",
        "Upload: Registration and Immunization Forms",
        "Upload: Toronto Public Health Immunization Form with your child's immunization record",
        "Provide: Toronto Public Health Immunization Form with immunization re"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at B.F. Toronto Centre For Early Childhood (45 Golfdown). Please find the required registration and immunization forms for Anya. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 8180
    }
  },
  {
    "flow": "custom",
    "centreId": "on-07205",
    "scenario": "\"registration-fee-25-00-non-refundable.pdf\" + decoy",
    "documents": [
      {
        "fileName": "registration-fee-25-00-non-refundable.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Fee ($25.00, non-refundable)",
          "sourceSentence": "A non-refundable Registration Fee of $25.00 prior to enrollment is required.",
          "status": "ready",
          "matchedDocument": "registration-fee-25-00-non-refundable.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Registration and Immunization Forms",
          "sourceSentence": "All Registration and Immunization Forms must be completed and submitted to the Centre's Supervisor ONE WEEK prior to enrollment.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Toronto Public Health Immunization Form with your child's immunization record",
          "sourceSentence": "Prior to admission, parents are required to complete a Toronto Public Health Immunization Form. A copy of your child's up to date immunization record must be attached and returned to the centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.6"
        }
      ],
      "missingItems": [
        "Upload: Registration and Immunization Forms",
        "Upload: Toronto Public Health Immunization Form with your child's immunization record"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at B.F. Toronto Centre For Early Childhood (45 Golfdown). Priya",
      "latencyMs": 1306
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-07205",
    "scenario": "\"registration-fee-25-00-non-refundable.pdf\" + decoy",
    "documents": [
      {
        "fileName": "registration-fee-25-00-non-refundable.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Toronto Public Health Immunization Form with Anya's immuniza",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Fee ($25.00, non-refundable)",
          "sourceSentence": "A non-refundable Registration Fee of $25.00 prior to enrollment is required.",
          "status": "ready",
          "matchedDocument": "registration-fee-25-00-non-refundable.pdf",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Registration and Immunization Forms",
          "sourceSentence": "All Registration and Immunization Forms must be completed and submitted to the Centre's Supervisor ONE WEEK prior to enrollment.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Toronto Public Health Immunization Form with your child's immunization record",
          "sourceSentence": "Prior to admission, parents are required to complete a Toronto Public Health Immunization Form. A copy of your child's up to date immunization record must be attached and returned to the centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.6"
        }
      ],
      "missingItems": [
        "Upload: Registration and Immunization Forms",
        "Upload: Toronto Public Health Immunization Form with your child's immunization record",
        "Provide: Toronto Public Health Immunization Form with Anya's immuniza"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care with a preferred start date of March 2027 at B.F. Toronto Centre For Early Childhood (45 Golfdown). Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 2562
    }
  },
  {
    "flow": "custom",
    "centreId": "on-07205",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Emergency contact",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Fee ($25.00, non-refundable)",
          "sourceSentence": "A non-refundable Registration Fee of $25.00 prior to enrollment is required.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Registration and Immunization Forms",
          "sourceSentence": "All Registration and Immunization Forms must be completed and submitted to the Centre's Supervisor ONE WEEK prior to enrollment.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Toronto Public Health Immunization Form with your child's immunization record",
          "sourceSentence": "Prior to admission, parents are required to complete a Toronto Public Health Immunization Form. A copy of your child's up to date immunization record must be attached and returned to the centre.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Parent Handbook (source link not found), PDF p.6"
        }
      ],
      "missingItems": [
        "Upload: Registration and Immunization Forms",
        "Upload: Toronto Public Health Immunization Form with your child's immunization record",
        "Provide: Emergency contact"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at B.F. Toronto Centre For Early Childhood (45 Golfdown), with a preferred start date of March 2027. Priya",
      "latencyMs": 1446
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-07205",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "23 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Toronto Public Health Immunization Form with Anya's immuniza",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Registration Fee ($25.00, non-refundable)",
          "sourceSentence": "A non-refundable Registration Fee of $25.00 prior to enrollment is required.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Registration and Immunization Forms",
          "sourceSentence": "All Registration and Immunization Forms must be completed and submitted to the Centre's Supervisor ONE WEEK prior to enrollment.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.3"
        },
        {
          "requirement": "Toronto Public Health Immunization Form with your child's immunization record",
          "sourceSentence": "Prior to admission, parents are required to complete a Toronto Public Health Immunization Form. A copy of your child's up to date immunization record must be attached and returned to the centre.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Parent Handbook (source link not found), PDF p.6"
        }
      ],
      "missingItems": [
        "Upload: Registration and Immunization Forms",
        "Upload: Toronto Public Health Immunization Form with your child's immunization record",
        "Provide: Toronto Public Health Immunization Form with Anya's immuniza"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at B.F. Toronto Centre For Early Childhood (45 Golfdown) starting March 2027. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 2597
    }
  },
  {
    "flow": "custom",
    "centreId": "on-12256",
    "scenario": "no documents",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Proof of immunization (or a completed standard exemption form)",
          "sourceSentence": "all paperwork around immunization – either proof of immunization or one of the two completed standard forms – must be kept in a child's record and ideally should be on file by the time the child begins attending the licensed program.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.100",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Section 69 and subsection 70(1) are in place as part of emergency planning/management; having important contact information readily available allows for quick contact with parents and emergency services.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.239",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        }
      ],
      "missingItems": [
        "Upload: Proof of immunization (or a completed standard exemption form)",
        "Upload: Emergency contact information"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting in March 2027 at Family Day Care Services - Mary Ward Child Care Centre. Please find our application details enclosed. Priya",
      "latencyMs": 1210
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-12256",
    "scenario": "no documents",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        },
        {
          "label": "Proof of immunization or completed standard exemption form",
          "value": "",
          "source": "parent to provide"
        }
      ],
      "checklist": [
        {
          "requirement": "Proof of immunization (or a completed standard exemption form)",
          "sourceSentence": "all paperwork around immunization – either proof of immunization or one of the two completed standard forms – must be kept in a child's record and ideally should be on file by the time the child begins attending the licensed program.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Child Care Centre Licensing Manual, PDF p.100",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Section 69 and subsection 70(1) are in place as part of emergency planning/management; having important contact information readily available allows for quick contact with parents and emergency services.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Child Care Centre Licensing Manual, PDF p.239",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        }
      ],
      "missingItems": [
        "Upload: Proof of immunization (or a completed standard exemption form)",
        "Upload: Emergency contact information",
        "Provide: Proof of immunization or completed standard exemption form"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care starting in March 2027 at Family Day Care Services - Mary Ward Child Care Centre. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 8174
    }
  },
  {
    "flow": "custom",
    "centreId": "on-12256",
    "scenario": "\"proof-of-immunization-or-a-completed-sta.pdf\" + decoy",
    "documents": [
      {
        "fileName": "proof-of-immunization-or-a-completed-sta.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Proof of immunization (or a completed standard exemption form)",
          "sourceSentence": "all paperwork around immunization – either proof of immunization or one of the two completed standard forms – must be kept in a child's record and ideally should be on file by the time the child begins attending the licensed program.",
          "status": "ready",
          "matchedDocument": "proof-of-immunization-or-a-completed-sta.pdf",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.100",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Section 69 and subsection 70(1) are in place as part of emergency planning/management; having important contact information readily available allows for quick contact with parents and emergency services.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.239",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care starting in March 2027 at Family Day Care Services - Mary Ward Child Care Centre. Priya",
      "latencyMs": 1159
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-12256",
    "scenario": "\"proof-of-immunization-or-a-completed-sta.pdf\" + decoy",
    "documents": [
      {
        "fileName": "proof-of-immunization-or-a-completed-sta.pdf",
        "attachedTo": ""
      },
      {
        "fileName": "family-vacation-photo.jpg",
        "attachedTo": ""
      }
    ],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Proof of immunization (or a completed standard exemption form)",
          "sourceSentence": "all paperwork around immunization – either proof of immunization or one of the two completed standard forms – must be kept in a child's record and ideally should be on file by the time the child begins attending the licensed program.",
          "status": "ready",
          "matchedDocument": "proof-of-immunization-or-a-completed-sta.pdf",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.100",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Section 69 and subsection 70(1) are in place as part of emergency planning/management; having important contact information readily available allows for quick contact with parents and emergency services.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.239",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care at Family Day Care Services - Mary Ward Child Care Centre, with a preferred start date of March 2027. Anya is 22 months old. I have attached proof-of-immunization-or-a-completed-sta.pdf and family-vacation-photo.jpg. Thank you. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 2050
    }
  },
  {
    "flow": "custom",
    "centreId": "on-12256",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "response": {
      "success": true,
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Proof of immunization (or a completed standard exemption form)",
          "sourceSentence": "all paperwork around immunization – either proof of immunization or one of the two completed standard forms – must be kept in a child's record and ideally should be on file by the time the child begins attending the licensed program.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Child Care Centre Licensing Manual, PDF p.100",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Section 69 and subsection 70(1) are in place as part of emergency planning/management; having important contact information readily available allows for quick contact with parents and emergency services.",
          "status": "missing",
          "setBy": "ai",
          "citation": "Child Care Centre Licensing Manual, PDF p.239",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information"
      ],
      "noteToCentre": "I'm applying for my child Anya for full day care at Family Day Care Services - Mary Ward Child Care Centre with a preferred start date of March 2027. Priya",
      "latencyMs": 5970
    }
  },
  {
    "flow": "langgraph",
    "centreId": "on-12256",
    "scenario": "parent marked: 1 done",
    "documents": [],
    "approval": "cancelled",
    "draftStatusAfter": "Draft",
    "response": {
      "success": true,
      "flow": "langgraph",
      "status": "awaiting approval",
      "fields": [
        {
          "label": "Child name",
          "value": "Anya",
          "source": "family profile"
        },
        {
          "label": "Child age",
          "value": "22 months",
          "source": "family profile"
        },
        {
          "label": "Care type",
          "value": "Full day",
          "source": "family profile"
        },
        {
          "label": "Preferred start date",
          "value": "March 2027",
          "source": "family profile"
        }
      ],
      "checklist": [
        {
          "requirement": "Proof of immunization (or a completed standard exemption form)",
          "sourceSentence": "all paperwork around immunization – either proof of immunization or one of the two completed standard forms – must be kept in a child's record and ideally should be on file by the time the child begins attending the licensed program.",
          "status": "ready",
          "setBy": "rules",
          "citation": "Child Care Centre Licensing Manual, PDF p.100",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        },
        {
          "requirement": "Emergency contact information",
          "sourceSentence": "Section 69 and subsection 70(1) are in place as part of emergency planning/management; having important contact information readily available allows for quick contact with parents and emergency services.",
          "status": "missing",
          "setBy": "rules",
          "citation": "Child Care Centre Licensing Manual, PDF p.239",
          "sourceUrl": "https://www.ontario.ca/document/child-care-centre-licensing-manual"
        }
      ],
      "missingItems": [
        "Upload: Emergency contact information"
      ],
      "noteToCentre": "I'm applying for my child Anya for Full day care starting March 2027 at Family Day Care Services - Mary Ward Child Care Centre. Please let me know the next steps. Priya",
      "aiMode": "gemini",
      "modelUsed": "gemini-3.5-flash-lite",
      "latencyMs": 1544
    }
  }
]
```

</details>
