# Technical Research: Automated Phishing Email Detection

The objective of this research is to establish a documented foundation for a **passive, static, non-invasive phishing analyzer** using message headers, plain text, HTML, and attachment metadata, without visiting URLs, executing scripts, or opening attachments.

Primary sources, technical standards, and institutional documentation are prioritized. The reference window is December 2023–December 2026, with exceptions for foundational standards and relevant older publications.

An important update identified in the original research is that RFC 7489, the original DMARC specification, was superseded by [RFC 9989](https://www.rfc-editor.org/rfc/rfc9989.html) in May 2026. New implementations should consider this update while maintaining legacy compatibility.

## Classification criteria

Confidence refers to the strength of a signal as an indicator of phishing, not merely the accuracy with which it can be detected.

| Classification | Meaning |
|---|---|
| High | Technical evidence or a combination of characteristics strongly associated with impersonation or fraud. |
| Medium | Relevant signal requiring context or complementary evidence. |
| Low | Auxiliary signal frequently found in legitimate messages. |

False-positive (FP) risk is classified as low, medium, or high. These classifications are qualitative assessments proposed for the analyzer, not published statistical detection rates. Deterministically detecting a characteristic does not establish malicious intent with the same certainty.

## 1. Sender authentication: SPF, DKIM, and DMARC

### 1.1. What each mechanism verifies

| Mechanism | Purpose | Relevant field | Official standard |
|---|---|---|---|
| SPF | Whether a sending server is authorized to send on behalf of the SMTP envelope domain. | `smtp.mailfrom` | [RFC 7208 (2014)](https://www.rfc-editor.org/rfc/rfc7208.html) |
| DKIM | Whether the message's cryptographic signature is valid for the signing domain. | `header.d` | [RFC 6376 (2011)](https://www.rfc-editor.org/rfc/rfc6376.html) |
| DMARC | Whether at least one valid SPF or DKIM result aligns with the visible From domain. | `header.from` | [RFC 9989 (2026)](https://www.rfc-editor.org/rfc/rfc9989.html) |
| Authentication-Results | Standardized representation of authentication verification results. | `authserv-id`, `method=result` | [RFC 8601 (2019)](https://www.rfc-editor.org/rfc/rfc8601.html) |

### 1.2. Interpreting results

| Result | Signal or interpretation | Source | Confidence | FP risk |
|---|---|---|---|---|
| `spf=fail` | Server is not authorized by the evaluated domain's SPF policy. | [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) | Medium | Medium |
| `spf=softfail` | Server is probably unauthorized. | [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) | Low | High |
| `spf=neutral` | Policy makes no assertion about authorization. | [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) | Low | High |
| `spf=none` | No applicable SPF policy or evaluable identity. | [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) | Low | High |
| `spf=pass` | Authorized for the SMTP domain, not necessarily the visible sender. | [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) | Not a fraud signal | — |
| `dkim=fail` | Invalid signature; possible tampering or legitimate modification. | [RFC 6376](https://www.rfc-editor.org/rfc/rfc6376.html) | Medium | Medium |
| `dkim=none` | No DKIM signature. | [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) | Low | High |
| `dkim=pass` | Valid signature for the signing domain. | [RFC 6376](https://www.rfc-editor.org/rfc/rfc6376.html) | Not a fraud signal | — |
| `dmarc=fail` | No valid authentication mechanism aligned with the visible From domain. | [RFC 9989](https://www.rfc-editor.org/rfc/rfc9989.html) | High | Medium |
| `dmarc=none` | No applicable DMARC result, generally associated with no policy. | [Microsoft Learn](https://learn.microsoft.com/en-us/defender-office-365/email-authentication-troubleshoot) | Low | High |
| `temperror` | Temporary evaluation error. | [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) | Low | High |
| `permerror` | Permanent configuration or evaluation error. | [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) | Low | High |
| `compauth=fail` | Microsoft proprietary composite authentication failure. | [Microsoft SecOps](https://learn.microsoft.com/en-us/defender-office-365/email-auth-sec-ops-guide) | High | Medium |

Treat temporary and permanent errors as inconclusive, not automatic evidence of fraud.

### 1.3. DMARC alignment

DMARC requires at least one successful authentication mechanism aligned with the visible `From` domain. For example, under relaxed alignment, SPF may pass for `mail.empresa.example` and align with `empresa.example`, while DKIM passes for `fornecedor.example` but does not align. DMARC still passes.

| Mode | From domain | Authenticated domain | Aligned? |
|---|---|---|---|
| Relaxed (`r`) | `empresa.example` | `mail.empresa.example` | Yes |
| Relaxed (`r`) | `contato.empresa.example` | `envio.empresa.example` | Yes |
| Strict (`s`) | `empresa.example` | `mail.empresa.example` | No |
| Strict (`s`) | `empresa.example` | `empresa.example` | Yes |
| Either | `empresa.example` | `empresa-segura.example` | No |

Relaxed examples assume the same organizational domain. RFC 9989 introduces DNS Tree Walk for organizational-domain discovery, replacing the previous Public Suffix List approach for this purpose. A strictly offline analyzer can estimate alignment but cannot necessarily reconstruct the receiver's full DMARC evaluation.

### 1.4. Authentication combinations

| SPF | DKIM | DMARC | Interpretation | Fraud confidence | FP risk |
|---|---|---|---|---|---|
| Fail | Fail | Fail | Strong suspicion of visible-domain spoofing. | High | Medium |
| Pass | Pass | Fail | Neither authenticated domain aligns with visible sender. | High | Medium |
| Pass | Fail | Fail | SPF passed but is misaligned; DKIM failed. | High | Medium |
| Fail | Pass | Fail | DKIM passed but is misaligned; SPF failed. | High | Medium |
| Fail | Pass | Pass | Aligned DKIM; possible legitimate forwarding. | Low | High |
| Pass | Fail | Pass | Aligned SPF; possible legitimate modification. | Low | High |
| Pass | Pass | Pass | Domain authentication succeeded; phishing remains possible. | Low | High |
| None | None | None | No verifiable authentication. | Low | High |
| Fail | Fail | None | Authentication failures without conclusive DMARC result. | Medium | Medium |

Sources: [RFC 9989](https://www.rfc-editor.org/rfc/rfc9989.html), [Microsoft DMARC configuration](https://learn.microsoft.com/en-us/defender-office-365/email-authentication-dmarc-configure). Policies `p=reject` and `p=quarantine` are domain policies, not additional proof of malicious intent.

### 1.5. Example of suspected domain spoofing

```text
From: Support <suporte@empresa.example>
Authentication-Results: mx.receptor.example;
    spf=pass smtp.mailfrom=outro-dominio.example;
    dkim=pass header.d=outro-dominio.example;
    dmarc=fail header.from=empresa.example
```

Both SPF and DKIM authenticate a different domain. No aligned mechanism authenticates the visible domain. Suggested classification: high spoofing suspicion.

### 1.6. Limitations and supplementary headers

| Signal | Source | Confidence | FP risk |
|---|---|---|---|
| `Reply-To` domain differs from `From`. | [NIST Phish Scale](https://csrc.nist.gov/pubs/tn/2276/final) | Medium | High |
| Display name imitates a company but uses an unrelated address. | [Microsoft Anti-phishing](https://learn.microsoft.com/en-us/defender-office-365/anti-phishing-policies-about) | Medium | Medium |
| `Return-Path` differs from `From`, in isolation. | [RFC 7208](https://www.rfc-editor.org/rfc/rfc7208.html) | Low | High |
| Authentication-Results originates from an untrusted server. | [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) | Medium | Medium |
| Authentication headers are absent. | [RFC 8601](https://www.rfc-editor.org/rfc/rfc8601.html) | Low | High |

**Critical requirement:** never trust arbitrary Authentication-Results headers. Attackers can inject forged passing results. Identify results produced within the receiver's trust boundary. Consider ARC for forwarded messages when available and validated by trusted infrastructure.

## 2. Lookalike domains, typosquatting, and homoglyphs

Chromium documents criteria used to identify visually similar domains. Microsoft distinguishes spoofing (forging an existing domain) from impersonation (using a different domain to imitate a legitimate identity). An impersonating domain can pass SPF, DKIM, and DMARC.

### 2.1. Domain impersonation indicators

| ID | Signal | Source | Confidence | FP risk |
|---|---|---|---|---|
| DOM-01 | Small edit distance from a protected brand's registrable domain. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | Medium | Medium |
| DOM-02 | Visually similar character substitution, such as `o` and `0`. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | High | Low–medium |
| DOM-03 | Omitted, duplicated, or transposed brand letters. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | Medium | Medium |
| DOM-04 | Brand name in a subdomain of an unrelated registrable domain. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | High | Medium |
| DOM-05 | Domain resembles an organization impersonated in the email. | [CERT.br incident notification](https://www.cartilha.cert.br/docs/notificacoes/) | High | Low–medium |
| DOM-06 | Internationalized domain with `xn--` prefix. | [Unicode UTS #39](https://www.unicode.org/reports/tr39/) | Low | High |
| DOM-07 | Mixed visually similar scripts in a domain label. | [Unicode UTS #39](https://www.unicode.org/reports/tr39/) | Medium | Medium |
| DOM-08 | Unicode skeleton matches a protected brand but actual domain differs. | [Unicode UTS #39](https://www.unicode.org/reports/tr39/) | High | Low–medium |
| DOM-09 | Brand combined with login, secure, verify, or suporte on an unrecognized domain. | [Microsoft impersonation protection](https://learn.microsoft.com/en-us/defender-office-365/anti-phishing-policies-about) | Medium | Medium |
| DOM-10 | Similar brand domain under another TLD. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | Medium | High |
| DOM-11 | Many subdomains or characters in hostname. | Lexical heuristic; no universal official threshold identified. | Low | High |
| DOM-12 | Recently registered domain resembling an institution. | [CERT.br incident notification](https://www.cartilha.cert.br/docs/notificacoes/) | Medium | Medium |

### 2.2. Registrable-domain identification

Use the [Public Suffix List](https://publicsuffix.org/list/) rather than substring matching. For `login.contas.empresa.com.br`, the subdomains are `login.contas`, the registrable domain is `empresa.com.br`, and the public suffix is `com.br`. For `empresa.com.br.outrodominio.com`, the registrable domain is `outrodominio.com`.

| Hostname | Registrable domain | Interpretation |
|---|---|---|
| `empresa.com.br` | `empresa.com.br` | Reference domain |
| `mail.empresa.com.br` | `empresa.com.br` | Reference subdomain |
| `login.contas.empresa.com.br` | `empresa.com.br` | Reference subdomain |
| `empresa.com.br.outrodominio.com` | `outrodominio.com` | Possible impersonation |
| `empresa-segura.com.br` | `empresa-segura.com.br` | Independent domain |
| `empresaa.com.br` | `empresaa.com.br` | Possible typosquatting |
| `empresa.net` | `empresa.net` | Independent domain; ownership unknown |

A legitimate parent domain does not guarantee a safe page or subdomain: delegation, user-generated content, and compromise are possible. A company can also own multiple legitimate registrable domains; textual similarity cannot establish ownership.

### 2.3. Legitimate-domain catalog

| Field | Purpose |
|---|---|
| `brand_id` | Organization identifier |
| `brand_names` | Commercial names and variants |
| `official_domains` | Confirmed official domains |
| `authorized_subdomains` | Known authorized subdomains |
| `authorized_sender_domains` | Authorized sending domains |
| `authorized_link_domains` | Legitimate link domains |
| `trusted_service_providers` | Recognized third-party providers |
| `verification_source` | Evidence confirming the relationship |
| `last_verified_at` | Last verification date |

This is a proposed schema, not an official Google or Microsoft schema.

### 2.4. Punycode and homoglyphs

[Unicode UTS #39](https://www.unicode.org/reports/tr39/) defines mechanisms for identifying confusable characters. Latin `a` (U+0061) and Cyrillic `а` (U+0430) look similar but are distinct. Convert hostnames between ASCII/IDNA and Unicode, calculate UTS #39 skeletons, and compare with protected domains. Punycode alone is not evidence of phishing. No universally recommended Levenshtein threshold was identified; calibrate empirically.

## 3. Static link analysis

Extract URLs from plain text and HTML attributes, particularly `href` and `action`, without rendering the message in a browser. Google recommends checking the actual destination against the displayed description. Legitimate security and marketing services also rewrite URLs, so context matters.

### 3.1. Suspicious URL indicators

| ID | Signal | Source | Confidence | FP risk |
|---|---|---|---|---|
| URL-01 | Displayed institutional URL points to an unrelated domain in `href`. | [Google phishing guidance](https://support.google.com/mail/answer/8253?hl=en) | High | Medium |
| URL-02 | Account-access link points to a brand lookalike. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | High | Low |
| URL-03 | Unknown or unauthorized URL shortener. | [CSA Singapore](https://www.csa.gov.sg/alerts-and-advisories/advisories/advisory-on-risks-of-shortened-urls/) | Low | High |
| URL-04 | Literal IPv4 or IPv6 address in hostname. | [USENIX Security, 2025](https://www.usenix.org/system/files/usenixsecurity25-lain.pdf) | Medium | Medium |
| URL-05 | Redirect URL explicitly embeds another domain in parameters. | [Microsoft OAuth redirection abuse, 2026](https://www.microsoft.com/en-us/security/blog/2026/03/02/oauth-redirection-abuse-enables-phishing-malware-delivery/) | Medium | High |
| URL-06 | Known intermediary service obscures final destination. | [Microsoft ClickFix, 2025](https://www.microsoft.com/en-us/security/blog/2025/08/21/think-before-you-clickfix-analyzing-the-clickfix-social-engineering-technique/) | Medium | High |
| URL-07 | Credential request associated with HTTP without TLS. | [Google](https://support.google.com/mail/answer/8253?hl=en), indirect support and technical assessment | Medium | Medium |
| URL-08 | HTTPS alone. | Does not guarantee legitimacy. | None | — |
| URL-09 | Excessively long URL or many parameters. | Lexical heuristic; no universal official threshold found. | Low | High |
| URL-10 | Microsoft Safe Links rewriting. | [Microsoft Safe Links](https://learn.microsoft.com/en-us/defender-office-365/safe-links-about) | None in isolation | High |
| URL-11 | Brand appears only in path or parameters, not actual domain. | [Chromium](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md) | Medium | Medium |
| URL-12 | Credential form in email HTML submits to unauthorized external destination. | [Google](https://support.google.com/mail/answer/8253?hl=en), derived structural rule | High | Low |

### 3.2. Displayed URL versus actual destination

Synthetic example:

```html
<a href="https://outro-dominio.example">
    https://empresa.example
</a>
```

The displayed domain is `empresa.example`, but the `href` points to `outro-dominio.example`. Distinguish explicit URLs from generic action labels.

| Displayed text | Destination | Interpretation |
|---|---|---|
| `https://empresa.example` | `outro-dominio.example` | Explicit mismatch |
| Access my account | `empresa.example` | Normal |
| Click here | `empresa.example` | Normal in isolation |
| Access my account | Lookalike domain | Suspicious |
| `https://empresa.example` | Authorized tracking service | Possible false positive |
| Unsubscribe | Known marketing platform | Common in legitimate email |

### 3.3. Shorteners and redirects

Microsoft documented campaigns in 2025 and 2026 abusing redirects, including legitimate intermediary services. A known intermediary domain does not guarantee safety.

| Check | Possible offline? |
|---|---|
| Identify known shortener domain | Yes |
| Identify parameters such as `redirect`, `url`, `next` | Yes |
| Decode URL explicitly embedded in parameters | Yes |
| Interpret known URL rewriting formats | Yes |
| Confirm server will redirect | No |
| Identify full HTTP 301/302 chain | No |
| Detect JavaScript redirects on external pages | No |
| Confirm final page content | No |

A parameter named `redirect` does not prove the application redirects. Do not expand shorteners using HTTP or HEAD requests: this violates passive analysis and may reveal receipt or analysis to the campaign operator.

### 3.4. High-false-positive link signals

Use low weight for isolated long URLs (common in OAuth), tracking parameters such as `utm_source`, marketing and email delivery platforms, legitimate shorteners, cloud-storage links, security-gateway rewriting, and words such as login, account, secure, and verify. HTTPS should not automatically reduce the risk rating.

## 4. Credential requests, urgency, and social engineering

Key references: [CERT.br — Scams: Do Not Be Fooled (2026)](https://cartilha.cert.br/fasciculos/golpes/fasciculo-golpes-grafica.pdf) and [NIST TN 2276 — Phish Scale User Guide (November 2023)](https://csrc.nist.gov/pubs/tn/2276/final). NIST presents 23 cues in five categories: errors, technical indicators, visual presentation, language and content, and common manipulation tactics. CERT.br provides guidance relevant to Brazil, including emotional pressure, threats, false authority, and requests involving accounts, documents, and payments.

### 4.1. Linguistic and structural indicators

| ID | Signal | Source | Confidence | FP risk |
|---|---|---|---|---|
| SOC-01 | Direct request to send a password by email. | [Google](https://support.google.com/mail/answer/8253?hl=en) | High | Low |
| SOC-02 | Request for authentication code, token, or MFA code. | [CERT.br](https://cartilha.cert.br/fasciculos/) | High | Low |
| SOC-03 | Request to confirm credentials through unauthorized external link. | [Google](https://support.google.com/mail/answer/8253?hl=en) | High | Low |
| SOC-04 | Request for full banking details or sensitive information. | [NIST TN 2276](https://csrc.nist.gov/pubs/tn/2276/final) | Medium | Medium |
| SOC-05 | Threat of account blocking, suspension, or termination. | [Microsoft online scams](https://support.microsoft.com/en-us/support/protect-yourself-from-online-scams-and-attacks) | Medium | Medium |
| SOC-06 | Demand for immediate action or response. | [CERT.br scams](https://cartilha.cert.br/fasciculos/golpes/fasciculo-golpes-grafica.pdf) | Medium | High |
| SOC-07 | Artificially short deadline with negative consequences. | [NIST TN 2276](https://csrc.nist.gov/pubs/tn/2276/final) | Medium | Medium |
| SOC-08 | Request for secrecy or not consulting others. | [CERT.br scams](https://cartilha.cert.br/fasciculos/golpes/fasciculo-golpes-grafica.pdf) | Medium | Medium |
| SOC-09 | Impersonation of authority, manager, or technical support. | [NIST TN 2276](https://csrc.nist.gov/pubs/tn/2276/final) | Medium | Medium |
| SOC-10 | Extraordinary benefits or easy-money promises. | [CERT.br scams](https://cartilha.cert.br/fasciculos/golpes/fasciculo-golpes-grafica.pdf) | Medium | Medium |
| SOC-11 | Generic greeting and inadequate identification. | [NIST TN 2276](https://csrc.nist.gov/pubs/tn/2276/final) | Low | High |
| SOC-12 | Spelling, grammar, or formatting errors. | [NIST TN 2276](https://csrc.nist.gov/pubs/tn/2276/final) | Low | High |
| SOC-13 | Unexpected request to open a file or access a document. | [Microsoft online scams](https://support.microsoft.com/en-us/support/protect-yourself-from-online-scams-and-attacks) | Medium | High |
| SOC-14 | Instructions to execute system commands or disable security controls. | [Microsoft ClickFix, 2025](https://www.microsoft.com/en-us/security/blog/2025/08/21/think-before-you-clickfix-analyzing-the-clickfix-social-engineering-technique/) | High | Low–medium |
| SOC-15 | Unexpected request to enter a device code on a legitimate authentication portal. | [Microsoft device code phishing, 2026](https://www.microsoft.com/en-us/security/blog/2026/04/06/ai-enabled-device-code-phishing-campaign-april-2026/) | High | Medium |

### 4.2. Portuguese and English vocabulary

The following bilingual vocabulary is a proposed starting point derived from source categories, not an official NIST or CERT.br keyword list.

| Category | Portuguese | English |
|---|---|---|
| Urgency | urgente, imediatamente, ação necessária | urgent, immediately, action required |
| Deadline | últimas horas, até hoje, dentro de 24 horas | final notice, expires today, within 24 hours |
| Threat | conta bloqueada, acesso suspenso, cancelamento | account locked, suspended access, termination |
| Credentials | confirme sua senha, valide suas credenciais | confirm your password, verify your credentials |
| Authentication | informe o token, envie o código, confirme o acesso | provide your OTP, send the code, verify access |
| Account update | atualização cadastral, regularize seu cadastro | update your account, confirm your details |
| Authority | departamento de segurança, suporte técnico, administração | security department, IT support, administration |
| Secrecy | mantenha em segredo, não compartilhe | keep confidential, do not disclose |
| Financial issue | pagamento pendente, cobrança indevida | pending payment, unauthorized charge |
| Benefit | prêmio exclusivo, recompensa, pontos expirando | exclusive reward, prize, expiring points |
| Delivery | encomenda retida, taxa de liberação | package held, delivery fee |
| Action | clique aqui, acesse o link, abra o documento | click here, follow the link, open the document |

No validated bilingual dictionary with precision rates per phrase was identified. Test and calibrate this initial vocabulary.

### 4.3. Isolated words versus combinations

| Characteristics | Suggested risk |
|---|---|
| Urgency word | Low |
| Urgency + suspension threat | Medium |
| Urgency + login request | Medium |
| Login request + lookalike domain | High |
| Direct request to send password | High |
| MFA code request + external recipient | High |
| Threat + credentials + domain mismatch | Very high |
| Generic greeting + grammar errors | Low |
| Secrecy request + unexpected payment | High |

Consider proximity between words and the requested action, rather than simply counting suspicious terms. An awareness email instructing readers never to share passwords contains credential-related language without requesting credentials.

### 4.4. Linguistic limitations

In September 2026, NIST published [Phish Out of Water: A Large-Scale Study of Phishing Email Cues](https://www.nist.gov/publications/phish-out-water-large-scale-study-phishing-email-cues). The study involved more than 50,000 Walmart employees and evaluated 26 cues. Preliminary results found no differences in clicking behavior between the studied cue categories. Human-awareness categories should not automatically become probabilistic fraud scores. AI-generated messages may be polished, grammatically correct, and personalized; absence of linguistic errors does not establish legitimacy.

## 5. Attachments: dangerous extensions and double extensions

Suspicious attachment characteristics can be identified using MIME metadata alone, without opening, executing, or extracting files. Primary references are Gmail and Outlook blocked-extension lists and MITRE ATT&CK.

### 5.1. Extension categories

| ID | Category | Example extensions | Source | Confidence | FP risk |
|---|---|---|---|---|---|
| ATT-01 | Executables | `.exe`, `.com`, `.scr`, `.pif` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | High | Low–medium |
| ATT-02 | Scripts | `.js`, `.jse`, `.vbs`, `.vbe`, `.ps1`, `.wsf` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | High | Medium |
| ATT-03 | Command files | `.bat`, `.cmd`, `.wsh` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | High | Medium |
| ATT-04 | Installers | `.msi`, `.msp`, `.apk`, `.appx` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | Medium | Medium |
| ATT-05 | Shortcuts and execution references | `.lnk`, `.url`, `.hta` | [Outlook](https://support.microsoft.com/en-us/outlook/blocked-attachments-in-outlook) | High | Medium |
| ATT-06 | Disk images | `.iso`, `.img`, `.vhd`, `.dmg` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | Medium | Medium |
| ATT-07 | Libraries and components | `.dll`, `.cpl`, `.xll` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | High | Medium |
| ATT-08 | Macro-capable documents | `.docm`, `.xlsm`, `.pptm` | [Gmail macro policy](https://support.google.com/mail/answer/6590?hl=en) | Medium | High |
| ATT-09 | Archives | `.zip`, `.rar`, `.7z`, `.gz` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | Low | High |
| ATT-10 | Archive with password instructions in email | — | [Gmail password-protected files](https://support.google.com/mail/answer/6590?hl=en) | Medium | Medium |
| ATT-11 | HTML documents | `.html`, `.htm` | [Microsoft ClickFix, 2025](https://www.microsoft.com/en-us/security/blog/2025/08/21/think-before-you-clickfix-analyzing-the-clickfix-social-engineering-technique/) | Medium | Medium |
| ATT-12 | Images capable of active content | `.svg` | [Microsoft AI-obfuscated phishing, 2025](https://www.microsoft.com/en-us/security/blog/2025/09/24/ai-vs-ai-detecting-an-ai-obfuscated-phishing-campaign/) | Medium | Medium |
| ATT-13 | Conventional documents | `.pdf`, `.docx`, `.xlsx` | [NIST TN 2276](https://csrc.nist.gov/pubs/tn/2276/final) | Low | High |

Provider blocking policies identify potentially dangerous formats, not proof that every such file is malicious. A `.docm` extension indicates macro capability, not actual macro presence or maliciousness.

### 5.2. Double extensions

[MITRE ATT&CK T1036.007 — Double File Extension](https://attack.mitre.org/techniques/T1036/007/) documents the technique, including a detection strategy published in 2025. A seemingly harmless intermediate extension disguises a potentially dangerous final extension.

| Filename | Fraud confidence | FP risk |
|---|---|---|
| `fatura.pdf.exe` | High | Low |
| `comprovante.jpg.scr` | High | Low |
| `relatorio.docx.js` | High | Low |
| `documento.pdf.lnk` | High | Low |
| `invoice.pdf.cmd` | High | Low |
| `backup.tar.gz` | Low | High |
| `documento.v2.pdf` | None in isolation | High |
| `relatorio.final.docx` | None in isolation | High |
| `documentos.pdf.zip` | Low | High |

Do not flag every filename containing multiple dots. Prefer the combination of a conventional intermediate extension and a final execution-related or active-content extension.

### 5.3. MIME metadata

| Signal | Source | Confidence | FP risk |
|---|---|---|---|
| Dangerous final extension in `filename` | [Gmail](https://support.google.com/mail/answer/6590?hl=en) | High | Medium |
| Double extension ending in executable format | [MITRE T1036.007](https://attack.mitre.org/techniques/T1036/007/) | High | Low |
| Declared filename inconsistent with `Content-Type` | Technical heuristic; no official precision rate identified. | Medium | Medium |
| Unicode bidirectional control characters in filename | [Unicode UTS #39](https://www.unicode.org/reports/tr39/), indirect support | Medium | Medium |
| Missing or generic attachment name | Technical heuristic without identified specific validation. | Low | High |
| `Content-Transfer-Encoding: base64` | Normal attachment transport encoding. | None | High |
| ZIP file and password declared in message text | [Gmail](https://support.google.com/mail/answer/6590?hl=en), indirect indicator | Medium | Medium |

Decode MIME filenames appropriately, preserve the original for auditing, and compare final extensions case-insensitively. Without inspecting file bytes, actual file type, contents, malware, macros, embedded files, and encryption cannot be confirmed.

## 6. Automation feasibility

Distinguish detection of a characteristic from interpretation of its intent.

- **A — Deterministic:** directly verifiable from headers, HTML, text, or MIME metadata.
- **B — Deterministic with reference data:** requires local lists of domains, brands, extensions, or confusable characters.
- **C — Heuristic or contextual:** partially automatable with rules or AI, but requires interpretation.
- **D — Not verifiable under the proposed constraints:** requires external information, destination access, or attachment inspection.

| Check | Category | AI required? | Required data |
|---|---|---|---|
| Extract `From` domain | A | No | Headers |
| Extract SPF, DKIM, DMARC results | A | No | Headers |
| Validate trusted Authentication-Results origin | B | No | Headers and trusted servers |
| Compare From and Reply-To | A | No | Headers |
| Check exact domain equality | A | No | Headers |
| Verify organizational DMARC alignment | B/D | No | Previously available DNS and policy data |
| Determine registrable domain | B | No | Local PSL |
| Detect domain different from official one | B | No | Brand catalog |
| Detect subdomain of known domain | B | No | Domain catalog |
| Calculate edit distance | B | No | Brand catalog |
| Detect Punycode | A | No | Domain |
| Detect mixed scripts | B | No | Unicode data |
| Calculate homoglyph skeleton | B | No | UTS #39 |
| Extract URLs and href attributes | A | No | HTML and text |
| Compare displayed URL with href | A | No | HTML |
| Detect literal IP in URL | A | No | URL |
| Detect known shorteners | B | No | Shortener list |
| Detect redirect parameters | A | No | URL |
| Decode embedded destination | A | No | URL |
| Confirm final redirect destination | D | AI cannot resolve | External access |
| Detect password form in HTML | A | No | HTML |
| Detect urgency keywords | B | No | Local dictionary |
| Detect password-request patterns | B/C | Optional | Text and rules |
| Interpret threats and manipulation | C | Optional | Semantic context |
| Identify false authority | C | Optional | Organizational context |
| Determine whether a request was expected | C | Optional | History and context |
| Detect dangerous extensions | B | No | MIME metadata |
| Detect dangerous double extensions | B | No | Filename |
| Compare extension with declared MIME type | B | No | MIME metadata |
| Determine domain registration age | D | No | RDAP or external database |
| Confirm malware presence | D | AI cannot resolve | File content |
| Confirm malicious macros | D | AI cannot resolve | File content |
| Confirm compromise of legitimate account | D | AI cannot resolve | External telemetry |

Most technical indicators can be implemented without AI or internet access during analysis. AI is complementary, primarily for semantic and contextual interpretation.

## 7. Implementation priorities

### P0 — Strong indicators

| Proposed rule | Condition |
|---|---|
| `AUTH_DMARC_FAIL` | DMARC failed according to a trusted server. |
| `AUTH_ALIGNMENT_FAIL` | Valid authentication but no alignment with visible domain, confirmed by trusted result. |
| `DOMAIN_BRAND_IMPERSONATION` | Unauthorized domain imitates identified brand. |
| `DOMAIN_HOMOGLYPH_MATCH` | Skeleton matches protected domain. |
| `URL_DISPLAY_DOMAIN_MISMATCH` | Displayed URL differs from href domain without recognized exception. |
| `URL_CREDENTIAL_BRAND_MISMATCH` | Credentials requested on lookalike domain. |
| `ATTACHMENT_DANGEROUS_EXTENSION` | Final extension is on dangerous-format list. |
| `ATTACHMENT_DOUBLE_EXTENSION` | Apparently harmless extension followed by executable extension. |
| `SOCIAL_PASSWORD_REQUEST` | Direct, contextualized request to send password. |
| `SOCIAL_OTP_REQUEST` | Direct, contextualized request for authentication code. |

### P1 — Complementary indicators

| Proposed rule | Condition |
|---|---|
| `AUTH_SPF_FAIL` | SPF failure. |
| `AUTH_DKIM_FAIL` | DKIM failure. |
| `SENDER_REPLY_TO_MISMATCH` | Sender and reply domains differ. |
| `DOMAIN_TYPOSQUATTING` | Small edit distance from brand. |
| `DOMAIN_MIXED_SCRIPT` | Suspicious mixture of scripts. |
| `URL_IP_LITERAL` | Hostname is an IP address. |
| `URL_REDIRECT_PARAMETER` | Explicit external destination in URL parameter. |
| `ATTACHMENT_MIME_MISMATCH` | Declared MIME type and extension differ. |
| `ATTACHMENT_ACTIVE_CONTENT_TYPE` | Format capable of active content execution. |
| `SOCIAL_THREAT_WITH_ACTION` | Threat accompanied by requested action. |
| `SOCIAL_SECRECY_REQUEST` | Contextualized secrecy request. |

### P2 — Weak indicators

| Proposed rule | Condition |
|---|---|
| `AUTH_SPF_SOFTFAIL` | SPF returned softfail. |
| `AUTH_MISSING` | Authentication information missing. |
| `DOMAIN_PUNYCODE` | Internationalized domain. |
| `URL_SHORTENER` | URL shortener. |
| `URL_LEXICAL_COMPLEXITY` | Unusual length or structure. |
| `SOCIAL_URGENCY_KEYWORD` | Urgency-related words. |
| `SOCIAL_GENERIC_GREETING` | Generic greeting. |
| `SOCIAL_GRAMMAR_ERRORS` | Grammar errors. |
| `ATTACHMENT_ARCHIVE` | Archive attachment. |

These identifiers and priorities are architectural proposals, not official identifiers published by the sources.

## 8. Recommended analyzer architecture

```mermaid
flowchart TD
    A[Original EML / MIME message] --> B[Static parser: RFC 5322, MIME, Unicode, URLs]
    B --> C[Authentication: SPF, DKIM, DMARC]
    B --> D[Domains: PSL, IDNA, brands]
    B --> E[Links: href, IPs, mismatches]
    B --> F[Attachments: extensions and MIME]
    B --> G[Social engineering: PT-BR and EN rules]
    H[Versioned local reference data] --> I[Deterministic rule engine]
    C --> I
    D --> I
    E --> I
    F --> I
    G --> I
    I --> J[Optional contextual analysis: AI or human review]
    J --> K[Auditable result: risk, evidence, explanations, sources, limitations]
```

The deterministic engine combines evidence, handles exceptions, and deduplicates correlated signals.

### 8.1. Evidence structure

Each rule should produce an individual result for auditing, automated testing, and subsequent review.

```json
{
  "rule_id": "AUTH_DMARC_FAIL",
  "category": "sender_authentication",
  "detected": true,
  "detection_method": "deterministic",
  "detection_confidence": "high",
  "phishing_confidence": "high",
  "false_positive_risk": "medium",
  "evidence": {
    "header": "Authentication-Results",
    "method": "dmarc",
    "result": "fail",
    "header_from": "empresa.example",
    "trusted_authserv": true
  },
  "source": {
    "name": "RFC 9989",
    "url": "https://www.rfc-editor.org/rfc/rfc9989.html",
    "year": 2026
  },
  "limitations": [
    "Legitimate forwarding may affect authentication",
    "Authentication failure does not prove malicious intent"
  ]
}
```

Maintain separate fields for `detection_confidence` (certainty the characteristic was detected), `phishing_confidence` (strength as a fraud signal), `false_positive_risk` (likelihood of legitimate occurrence), `source` (supporting documentation), and `limitations` (conditions preventing definitive conclusions). Use an `unknown` state when information is insufficient; absence of evidence is not a negative result.

### 8.2. Operational security rules

| Operation | Recommended policy |
|---|---|
| HTTP and HTTPS requests | Prohibited during analysis |
| Remote shortener expansion | Prohibited |
| External image loading | Prohibited |
| Active HTML rendering | Prohibited |
| JavaScript execution | Prohibited |
| Opening attachments | Prohibited |
| Extracting archives | Prohibited |
| Macro execution | Prohibited |
| DNS queries during strictly offline analysis | Prohibited |
| MIME header decoding | Allowed |
| Static HTML element extraction | Allowed |
| URL normalization | Allowed |
| Local list lookup | Allowed |
| Local Punycode decoding | Allowed |

Additional MIME parser references: [RFC 2045](https://www.rfc-editor.org/info/rfc2045/) and [RFC 2231](https://www.rfc-editor.org/info/rfc2231/).

## 9. Consolidated bibliography

### Technical standards

| Document | Year | Application |
|---|---|---|
| [RFC 7208 — Sender Policy Framework](https://www.rfc-editor.org/rfc/rfc7208.html) | 2014 | SPF |
| [RFC 6376 — DKIM Signatures](https://www.rfc-editor.org/rfc/rfc6376.html) | 2011 | DKIM |
| [RFC 7489 — Original DMARC](https://www.rfc-editor.org/rfc/rfc7489.html) | 2015 | Legacy compatibility |
| [RFC 9989 — Updated DMARC](https://www.rfc-editor.org/rfc/rfc9989.html) | 2026 | Current DMARC |
| [RFC 8601 — Authentication-Results](https://www.rfc-editor.org/rfc/rfc8601.html) | 2019 | Authentication headers |
| [RFC 2045 — MIME](https://www.rfc-editor.org/info/rfc2045/) | 1996 | MIME structure |
| [RFC 2231 — MIME Parameter Extensions](https://www.rfc-editor.org/info/rfc2231/) | 1997 | Parameter encoding |
| [Unicode UTS #39](https://www.unicode.org/reports/tr39/) | 2026 revision | Homoglyphs and confusable characters |
| [Public Suffix List](https://publicsuffix.org/list/) | Continuously updated | Registrable domains |

### CERT.br / NIC.br / CGI.br

Brazilian references for social engineering, fraud detection, and domain impersonation.

- [Internet Security Handbook](https://cartilha.cert.br/)
- [Scams: Do Not Be Fooled — 2026](https://cartilha.cert.br/fasciculos/golpes/fasciculo-golpes-grafica.pdf)
- [Incident notification recommendations](https://www.cartilha.cert.br/docs/notificacoes/)

### NIST — National Institute of Standards and Technology

Phishing-cue taxonomy and research into human perception.

- [Phish Scale User Guide — TN 2276, 2023](https://csrc.nist.gov/pubs/tn/2276/final)
- [Phish Out of Water — September 2026](https://www.nist.gov/publications/phish-out-water-large-scale-study-phishing-email-cues)
- [Institutional phishing research](https://csrc.nist.gov/Projects/human-centered-cybersecurity/research-areas/phishing)

### Google / Chromium

Email authentication, URL comparison, lookalike protection, and dangerous extensions.

- [Avoid and report phishing emails](https://support.google.com/mail/answer/8253?hl=en)
- [Verify Gmail authentication](https://support.google.com/mail/answer/180707)
- [Blocked file types](https://support.google.com/mail/answer/6590?hl=en)
- [Chromium Lookalike Warnings](https://chromium.googlesource.com/chromium/src/+/master/docs/security/lookalikes/lookalike-domains.md)

### Microsoft Security

Operational header interpretation, impersonation, URL rewriting, and real-world campaigns.

- [Email authentication overview](https://learn.microsoft.com/en-us/defender-office-365/email-authentication-about)
- [Authentication troubleshooting — 2026](https://learn.microsoft.com/en-us/defender-office-365/email-authentication-troubleshoot)
- [SecOps Guide for Email Authentication](https://learn.microsoft.com/en-us/defender-office-365/email-auth-sec-ops-guide)
- [Anti-phishing Policies](https://learn.microsoft.com/en-us/defender-office-365/anti-phishing-policies-about)
- [Safe Links](https://learn.microsoft.com/en-us/defender-office-365/safe-links-about)
- [Blocked attachments in Outlook](https://support.microsoft.com/en-us/outlook/blocked-attachments-in-outlook)
- [OAuth Redirection Abuse — 2026](https://www.microsoft.com/en-us/security/blog/2026/03/02/oauth-redirection-abuse-enables-phishing-malware-delivery/)

### MITRE ATT&CK

Documented file-disguise techniques and detection strategies.

- [T1036.007 — Double File Extension](https://attack.mitre.org/techniques/T1036/007/)
- [DET0366 — Detection Strategy, 2025](https://attack.mitre.org/detectionstrategies/DET0366/)

### APWG — Anti-Phishing Working Group

Reports on campaigns, targeted brands, and trends. Useful for prioritizing and updating rules, not for independently defining precision.

- [Phishing Activity Trends Report — Q4 2025](https://docs.apwg.org/reports/apwg_trends_report_q4_2025.pdf)
- [eCrime 2025 accepted peer-reviewed submissions](https://apwg.org/reportphishing/ecrime-2025-accepted-peer-reviewed-submissions)

### USENIX Security

Academic research on phishing URL structure and lookalike detection.

- [URL Inspection Tasks: Helping Users Detect Phishing Links in Emails — 2025](https://www.usenix.org/conference/usenixsecurity25/presentation/lain)

## 10. Research limitations and methodological decisions

| Topic | Limitation |
|---|---|
| Confidence and false positives | Qualitative proposed classifications; no universally validated per-indicator rates identified. |
| Levenshtein distance | No universally recommended threshold identified. |
| PT-BR and EN vocabulary | Proposed list, not an official validated corpus. |
| Corporate domain ownership | Cannot be established solely from hostname structure. |
| Redirects | Final destinations cannot always be determined without external access. |
| Offline authentication | Reading existing results is not equivalent to independently revalidating SPF, DKIM, and DMARC. |
| Extensions | Provider blocking policies do not directly measure phishing probability. |
| APWG | Complementary trend reference, not a source of individual rule weights. |
| Dynamic documentation | Some Google, Microsoft, and Chromium pages lack clearly identifiable publication dates. |
| CERT.br | Text of the 2026 booklet was accessible in the original research, but direct visual PDF verification was not completed. |
| NIST Phish Scale | Published in November 2023, slightly outside the requested window; retained for relevance. |
| Licensing | NIST indicates that commercial use of its Phish Scale methodology requires contacting it for licensing. |

No empirical testing with a corpus of legitimate and fraudulent messages was performed. The priorities are initial implementation proposals, not experimental validation results.

## 11. Final recommendation

For a reliable, explainable analyzer with a low false-positive rate, use three layers:

| Layer | Technology | Responsibility |
|---|---|---|
| 1. Technical detection | Deterministic code | Headers, URLs, domains, Unicode, and attachments. |
| 2. Correlation | Rule engine | Combine indicators, handle exceptions, and prevent duplication. |
| 3. Interpretation | Optional AI and human review | Assess intent, context, and social engineering. |

SPF, DKIM, and DMARC indicators should not be added indiscriminately because they are correlated. The same applies to Punycode, mixed scripts, and homoglyphs, which can represent different manifestations of the same evidence.

Before establishing a definitive numerical score, validate the engine against a representative corpus of legitimate and fraudulent messages. Measure precision, recall, false-positive rate, and performance by rule category.

**Build a fully offline deterministic engine first, with traceable evidence and versioned rules.** Add AI later as an interpretive complement, never as a substitute for technical checks. The analyzer should explain precisely why a message was considered suspicious, which information was verified, and what remains unknown.
