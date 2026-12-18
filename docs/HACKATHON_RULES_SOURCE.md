# Cognizant Open Agentic Web Challenge

> **NOTICE: SUMMARY, NOT THE OFFICIAL TEXT.** This file is an entrant-written summary of the official
> Devpost rules (https://cognizant-agenticweb.devpost.com/rules). It is **not a complete or verbatim copy**.
> The official rules are authoritative wherever they differ from or go beyond this summary.

## Official Hackathon Rules and Project Compliance Reference

Official website:
https://cognizant-agenticweb.devpost.com/

Official rules:
https://cognizant-agenticweb.devpost.com/rules

Official specification:
https://github.com/cognizant-ai-labs/agentic-web

Official website integration instructions:
https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website

Official examples:
https://github.com/cognizant-ai-labs/agentic-web/tree/main/examples

Official conformance checker:
https://github.com/cognizant-ai-labs/agentic-web/tree/main/conformance

Project:
Innovation Intelligence Workspace

Document purpose:
This document summarizes and organizes the official hackathon rules
provided by the entrant for use during software development,
technical auditing, conformance testing and submission preparation.

The original official rules take precedence if any discrepancy exists.

---

# 1. Dates and Timing

## Submission Period

Start:
November 11, 2026, at 8:00 PM Pacific Time.

End:
January 11, 2027, at 8:00 AM Pacific Time.

Indian Standard Time:

- Start: November 12, 2026, at 9:30 AM IST.
- Deadline: January 11, 2027, at 9:30 PM IST.

## Judging Period

Start:
January 11, 2027, at 10:00 AM Pacific Time.

End:
January 18, 2027, at 5:00 PM Pacific Time.

Indian Standard Time:

- Start: January 11, 2027, at 11:30 PM IST.
- End: January 19, 2027, at 6:30 AM IST.

The application must remain available to authorized evaluators
throughout the judging period.

## Winners Announcement

On or around January 19, 2027, at 8:00 AM Pacific Time.

No purchase or payment is necessary to participate or win.

---

# 2. Sponsor, Administrator and Partners

Sponsor and Administrator:

Cognizant Technology Solutions Corporation.

Hackathon partners:

- Cognizant AI Lab
- Mozilla
- NANDA, MIT Media Lab
- Amazon Web Services
- UT Austin School of Computing
- AI Commons

The challenge promotes the development of an open agentic web
through interoperable agents, standard web technologies,
openness, transparency and user control.

---

# 3. Entrant Eligibility

The hackathon permits participation by:

- Individuals who have reached the legal age of majority.
- Teams of eligible individuals.
- Eligible legally established organizations.
- Eligible employees of the sponsor or partners, subject to
  separate employee prize restrictions.

Individuals may participate individually and as members of
eligible teams or organizations.

Teams and organizations must appoint an authorized representative.

Restrictions include:

- Jurisdictions where participation or prize receipt is prohibited.
- Sanctioned jurisdictions identified in the official rules.
- Individuals or organizations involved in administering the event,
  except where expressly permitted.
- Judges and individuals with specified relationships to judges.
- Actual or apparent conflicts of interest.

Employees participating under the employee entrant category
are eligible only for the designated Employee Prize.

Personal eligibility must be verified separately by the entrant.
Technical project compliance does not establish personal eligibility.

---

# 4. Registration and Entry Requirements

The entrant must:

1. Register through the official Devpost hackathon website.
2. Join the hackathon.
3. Obtain access to the required development tools.
4. Develop a qualifying project.
5. Complete the required submission fields before the deadline.
6. Provide all mandatory submission materials.

Otari registration is optional.

The official rules state that entrants will receive information
about accessing Otari credits after registration.

Do not assume that any credits are available until confirmed.

---

# 5. Mandatory Project Requirements

## Requirement 1: Working Open Agentic Website

The project must be a functioning website developed using
standard open web technologies.

It must conform to the Open Agentic Web specification published
by Cognizant as of the beginning of the submission period.

The implementation must examine the applicable specification
version and current organizer guidance.

Possible standard technologies include:

- HTML
- CSS
- JavaScript
- JSON
- React
- HTTPS
- Standard browser APIs

These examples do not impose a mandatory frontend framework.

## Requirement 2: Public Accessibility

The submitted project must:

- Have a publicly accessible website URL.
- Function consistently in a current web browser.
- Provide working functionality.
- Match the capabilities described in the submission.
- Match the functionality shown in the demonstration video.

A localhost-only project is insufficient for final submission.

## Requirement 3: Existing Projects

Existing projects are explicitly permitted.

If the project existed before the submission period, it must
receive significant improvements during the submission period.

The entrant must explain those improvements.

For Innovation Intelligence Workspace:

- Preserve the original project.
- Develop meaningful improvements during the submission period.
- Maintain a Git history documenting the actual work performed.
- Document improvements in CHANGELOG.md.
- Document the new agentic architecture.
- Document security, efficiency and functionality improvements.
- Include a before-and-after comparison where possible.

Do not fabricate commit dates or development history.

## Requirement 4: Third-Party Integrations

Any third-party SDK, API, model, dataset, dependency or service
must be used in accordance with its applicable terms and licenses.

Relevant project integrations may include:

- GitHub API
- Gemini API
- Groq API
- OpenRouter
- Otari
- Sentence Transformers
- Local language models
- Cognizant Open Agentic Web runtime
- React
- Node.js
- Python
- Database and hosting services

Maintain an inventory of dependencies and external services.

Document relevant licensing and usage restrictions.

Do not circumvent provider limits or access restrictions.

---

# 6. Mandatory Open Agentic Web Components

This section is critical for Stage One qualification.

## 6.1 Public Agent Network Definition

The website must publish a conforming JSON file describing:

- Its agent network.
- Agent capabilities.
- Network behavior and relationships.
- Relevant tools and actions.

The exact JSON structure must follow the official specification.

Do not invent field names or schemas.

Implement any required agent manifest, network files,
discovery metadata and links according to the specification.

Potential file names include:

- agent-manifest.json
- innovation.network.json
- links.json

Confirm exact file names, required fields and paths from the
applicable official specification and integration instructions.

## 6.2 Browser Agent Runtime

The website must provide a runtime capable of executing
the agent network inside the user's browser.

The project must:

- Integrate the official browser runtime appropriately.
- Load the real agent network.
- Execute agent behavior in the browser.
- Support the required model interaction mechanisms.
- Follow the official runtime integration instructions.

A backend-only chatbot does not establish this requirement.

The backend can continue providing application services,
database operations, GitHub interactions, local ML processing
and supported model proxy functionality.

## 6.3 Agent Interaction Interface

The website must provide an interface through which users
or agents can interact with the published agent network.

For Innovation Intelligence Workspace, the interface should
allow users to request actions such as:

- Analyze my project idea.
- Discover similar GitHub repositories.
- Compare proposed features.
- Show supporting evidence.
- Identify potential innovation gaps.
- Refine my project idea.
- Generate an MVP blueprint.

The exact interface design may be customized while preserving
required runtime functionality.

## 6.4 Agent-to-Website Interaction

The agent network must meaningfully interact with the website.

For this project, agents should perform genuine operations
through application tools and capabilities.

Examples:

- Initiate repository research.
- Retrieve existing repository evidence.
- Access comparison information.
- Update the user's analysis workspace.
- Select innovation opportunities.
- Retrieve saved analyses.
- Generate a blueprint from selected improvements.

These capabilities must perform real application operations.

Do not fabricate tool executions or return hardcoded success
responses to satisfy the checker.

## 6.5 Model Configuration

An interface allowing users to configure LLMs and API keys
is optional under the hackathon rules.

However, this is an explicit requirement of our project because
we intend to support:

- Two free lifetime sponsored analyses.
- Bring Your Own Key after the sponsored trials.
- Compatible model provider configuration.
- Secure provider authentication.
- Provider quota awareness.

Follow the exact credential and model-router requirements
of the official specification.

## 6.6 Cross-Website Agent Interaction

Interaction with other agentic websites is optional.

This includes:

- Calling other compatible agent networks.
- Accepting calls from other compatible agent networks.

Cross-website interoperability may improve the demonstration
when it provides genuine user value.

It is not a mandatory dependency of the current project.

Prioritize the core analyzer and mandatory conformance first.

---

# 7. Official Specification and Conformance Testing

The coding agent must inspect:

1. The official agentic-web repository.
2. The applicable specification version.
3. The official agentify-website skill.
4. The browser runtime.
5. The example implementations.
6. The conformance checker and its documentation.
7. Any official organizer clarifications relevant to judging.

Record the version or commit of the official resources used.

Identify all requirements that apply to the website.

This includes, where specified:

- Agent discovery.
- Manifest validity.
- Network schema validity.
- Runtime execution.
- Capability discovery.
- Public resource accessibility.
- HTTPS.
- Required cross-origin access.
- Model connection behavior.
- Agent actions.
- Permission and confirmation behavior.
- Credential isolation.
- Browser compatibility.

Do not assume that a requirement is mandatory without
checking the specification.

## Official Checker

Use the official checker from:

https://github.com/cognizant-ai-labs/agentic-web/tree/main/conformance

Consult its current documentation before execution.

Example local command:

    node conformance/check_site.mjs http://localhost:5173/ --local-site

Example public deployment command:

    node conformance/check_site.mjs https://your-deployed-site.com/

Confirm the actual supported arguments and requirements.

The application must be tested using the real local port
and actual public deployment URL.

## Testing Integrity

- Never modify the official checker to bypass failures.
- Never hardcode responses intended to deceive the checker.
- Never fabricate conformance reports.
- Never represent file-only validation as complete conformance.
- Identify tests that were skipped or could not run.
- Distinguish scripted tests from actual model execution.
- Fix the real underlying implementation when tests fail.
- Repeat tests after changes.
- Save sanitized conformance reports.

Official conformance testing is important evidence of
technical readiness.

The organizers retain final authority over qualification.

---

# 8. Public Testing and Judge Access

The project must be available to the sponsor, administrator
and judges free of charge and without usage restrictions
throughout the judging period.

For Innovation Intelligence Workspace:

Normal public users:

- Receive two successful lifetime sponsored analyses.
- Can connect their own compatible model provider afterwards.
- Can continue viewing their existing reports.

Authorized hackathon evaluators:

- Must receive free and unrestricted evaluation access.
- Must not be blocked by the normal two-trial limit.
- Must not be required to purchase credits.
- Must have sufficient working inference capacity.
- Must be able to evaluate all relevant project functionality.

Implement a secure evaluator access mechanism.

Do not create insecure publicly accessible authentication bypasses.

Public agent discovery and browser conformance checks must
remain accessible according to the official specification.

The project must remain operational through the judging period.

Avoid relying exclusively on the developer's laptop for
public availability.

---

# 9. Mandatory Submission Materials

The entrant must prepare the following.

## 9.1 Public Website URL

A link to the functioning deployed website.

## 9.2 Project Description

Explain:

- The problem being solved.
- The intended audience.
- Project functionality.
- Major implemented features.
- Agent network behavior.
- How the project uses the Open Agentic Web specification.
- Real-world usefulness

## 9.3 Submission requirements (summary)

- Provide a publicly accessible and functioning Open Agentic Web website URL.
- Provide a description explaining the project's features and functionality.
- Include one or more website screenshots.
- Provide a demonstration video under two minutes.
- The video should show the actual application running in a browser and include the entrant explaining the project.
- Upload the demonstration publicly to YouTube and include its link in the Devpost submission.
- Only use third-party copyrighted material, trademarks and music with appropriate permission.
- Submission materials must be in English or include English translations.
- Explain the significant improvements made to the existing project during the submission period.
- Ensure compliance with applicable third-party software licenses, API terms, ownership and intellectual property requirements.
- Provide authorized judges, sponsors and administrators unrestricted free access throughout the judging period.

---

# 10. Judging Criteria (summary)

## Stage One

Pass/fail evaluation of conformity with the Open Agentic Web specification.

## Stage Two

Four equally weighted criteria:

1. Technological implementation (25%): engineering quality and effective application of the Open Agentic Web specification.
2. Design (25%): a polished, functional and coherent product experience.
3. Potential impact (25%): credible evidence of solving a real problem for a specific audience. Community contributions may also be considered.
4. Quality of the idea (25%): creativity, originality and understanding of the problem.

---

# 11. Optional Elements

- Visitor LLM and API key configuration.
- Cross-website agent communication.
- Additional tools or services shared with the community.

---

*End of summary. The official Devpost rules remain authoritative.*
