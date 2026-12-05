/**
 * Bilingual (PT-BR / EN) lexical patterns for social engineering.
 *
 * Every regex runs against text produced by `normalizeForMatching`: lowercase,
 * no diacritics, ASCII apostrophes. Patterns are written without accents
 * accordingly. Each match is a weak signal. Context rules (negation, quotes,
 * educational framing) live in `detector.ts`, not here.
 *
 * Patterns use bounded quantifiers only, so matching cost stays linear in the
 * input length.
 */

export type SocialEngineeringGroup =
  | 'credential_request'
  | 'threat'
  | 'urgency'
  | 'secrecy'
  | 'authority'
  | 'risky_action';

export type SocialEngineeringLanguage = 'pt' | 'en';

export interface SocialEngineeringPattern {
  readonly id: string;
  readonly group: SocialEngineeringGroup;
  readonly language: SocialEngineeringLanguage;
  readonly weight: number;
  readonly regex: RegExp;
}

export const SOCIAL_ENGINEERING_GROUPS: readonly SocialEngineeringGroup[] = [
  'credential_request',
  'threat',
  'urgency',
  'secrecy',
  'authority',
  'risky_action',
];

export const SOCIAL_ENGINEERING_PATTERNS: readonly SocialEngineeringPattern[] = [
  {
    id: 'pt.credential.request_verb_noun',
    group: 'credential_request',
    language: 'pt',
    weight: 30,
    regex: /\b(?:confirme|confirmem|confirma|informe|informem|envie|enviem|digite|digitem|insira|insiram|fornecam|forneca|atualize|atualizem|valide|validem|responda|respondam|compartilhe|compartilhem|repasse|repassem|peca|pecam|pedir|pedimos|pediremos|solicitamos|solicitaremos|solicite|solicitem)\b[^.!?;:\n,]{0,40}?\b(?:senha|senhas|pin|codigo|codigos|otp|token|cvv|credenciais?|login|usuario)\b/g,
  },
  {
    id: 'pt.credential.code_noun_phrase',
    group: 'credential_request',
    language: 'pt',
    weight: 10,
    regex: /\b(?:codigo|codigos|token|otp) de (?:verificacao|seguranca|autenticacao|acesso|confirmacao|ativacao)\b/g,
  },
  {
    id: 'pt.credential.sensitive_data_request',
    group: 'credential_request',
    language: 'pt',
    weight: 20,
    regex: /\b(?:confirme|confirmem|confirma|informe|informem|envie|enviem|digite|digitem|insira|insiram|forneca|fornecam|pedir|peca|pecam|atualize|atualizem|valide|validem|responda|respondam|compartilhe|compartilhem|repasse|repassem|pedimos|solicitamos|solicite|solicitem)\b[^.!?;:\n,]{0,40}?\b(?:dados bancarios|dados sensiveis|dados do cartao|numero do cartao|conta bancaria)\b/g,
  },
  {
    id: 'pt.threat.account_restricted',
    group: 'threat',
    language: 'pt',
    weight: 25,
    regex: /\b(?:sua|seu|suas|seus)\s+(?:conta|acesso|cadastro|cartao|perfil|dados|assinatura|servico|plano)\s+(?:sera|serao|foi|foram|esta|estao|ficara|ficarao|vai\s+ser)\s+(?:bloquead[oa]s?|suspens[oa]s?|encerrad[oa]s?|cancelad[oa]s?|excluid[oa]s?|removid[oa]s?|desativad[oa]s?|limitad[oa]s?|restringid[oa]s?)\b/g,
  },
  {
    id: 'pt.threat.account_will_be',
    group: 'threat',
    language: 'pt',
    weight: 25,
    regex: /(?<!\b(?:sua|seu|suas|seus)\s)\b(?:conta|acesso|cadastro|cartao)\s+(?:sera|serao|ficara|ficarao|vai\s+ser)\s+(?:bloquead[oa]s?|suspens[oa]s?|encerrad[oa]s?|cancelad[oa]s?|desativad[oa]s?)\b/g,
  },
  {
    id: 'pt.threat.legal_consequence',
    group: 'threat',
    language: 'pt',
    weight: 25,
    regex: /\b(?:voce|vc)\s+(?:sera|serao|podera\s+ser|pode\s+ser|vai\s+ser)\s+(?:processad[oa]s?|multad[oa]s?|denunciad[oa]s?|responsabilizad[oa]s?|presad[oa]s?|preso)\b/g,
  },
  {
    id: 'pt.threat.legal_action',
    group: 'threat',
    language: 'pt',
    weight: 20,
    regex: /\b(?:medidas\s+legais|acao\s+judicial|processo\s+judicial|boletim\s+de\s+ocorrencia\s+contra)\b/g,
  },
  {
    id: 'pt.urgency.urgent_term',
    group: 'urgency',
    language: 'pt',
    weight: 10,
    regex: /\b(?:urgente|urgentemente|imediatamente|agora\s+mesmo|ultima\s+chance|ultimo\s+aviso|ultima\s+notificacao|prazo\s+final)\b/g,
  },
  {
    id: 'pt.urgency.deadline',
    group: 'urgency',
    language: 'pt',
    weight: 15,
    regex: /\b(?:ate\s+hoje|hoje\s+mesmo|em\s+\d{1,3}\s+horas?|nas\s+proximas\s+\d{1,3}\s+horas?|em\s+(?:ate\s+)?\d{1,3}\s+minutos?|prazo\s+de\s+\d{1,3}\s+horas?)\b/g,
  },
  {
    id: 'pt.secrecy.do_not_tell',
    group: 'secrecy',
    language: 'pt',
    weight: 20,
    regex: /\bnao\s+(?:conte|comente|avise|mencione|divulgue|fale|mostre|informe)\s+(?:a\s+ninguem|para\s+ninguem|com\s+ninguem|ao\s+banco|a\s+sua\s+familia|ao\s+seu\s+gerente)\b/g,
  },
  {
    id: 'pt.secrecy.keep_confidential',
    group: 'secrecy',
    language: 'pt',
    weight: 20,
    regex: /\bmantenha\s+(?:\w+\s+){0,3}?em\s+sigilo\b|\bsem\s+(?:contar|avisar|comentar|informar)\s+(?:a\s+ninguem|ao\s+banco|para\s+ninguem)\b/g,
  },
  {
    id: 'pt.secrecy.is_confidential',
    group: 'secrecy',
    language: 'pt',
    weight: 10,
    regex: /\bisso\s+e\s+(?:confidencial|sigiloso|secreto)\b/g,
  },
  {
    id: 'pt.authority.self_role',
    group: 'authority',
    language: 'pt',
    weight: 15,
    regex: /\b(?:sou|somos)\s+(?:o|a|um|uma|do|da)?\s*(?:gerente|diretor|diretora|presidente|ceo|auditor|auditora|fiscal|policial|delegad[oa]|advogad[oa])\b/g,
  },
  {
    id: 'pt.authority.institution_action',
    group: 'authority',
    language: 'pt',
    weight: 15,
    regex: /\b(?:o\s+)?(?:banco|receita\s+federal|policia\s+federal|policia|justica|departamento\s+de\s+ti|equipe\s+de\s+seguranca|setor\s+de\s+seguranca|departamento\s+de\s+seguranca)\s+(?:detectou|identificou|solicita|exige|requer|determinou|bloqueou|esta\s+solicitando)\b/g,
  },
  {
    id: 'pt.authority.on_behalf',
    group: 'authority',
    language: 'pt',
    weight: 15,
    regex: /\bem\s+nome\s+d[oae]s?\s+(?:banco|receita|policia|justica|departamento|equipe|setor|empresa)\b/g,
  },
  {
    id: 'pt.authority.security_team_reference',
    group: 'authority',
    language: 'pt',
    weight: 10,
    regex: /\b(?:equipe|time|departamento|setor)\s+de\s+(?:seguranca|ti|fraudes?|suporte\s+tecnico|tecnologia\s+da\s+informacao)\b/g,
  },
  {
    id: 'pt.risky.click_link',
    group: 'risky_action',
    language: 'pt',
    weight: 10,
    regex: /\b(?:clique|acesse|toque)\s+(?:aqui|no\s+link|neste\s+link|nesse\s+link|abaixo|em\s+seguir|o\s+link)\b/g,
  },
  {
    id: 'pt.risky.run_file',
    group: 'risky_action',
    language: 'pt',
    weight: 15,
    regex: /\b(?:baixe|abra|instale|execute|habilite|ative)\s+(?:o\s+|a\s+|este\s+|esse\s+|um\s+|uma\s+|as\s+|os\s+)?(?:anexo|arquivo|programa|aplicativo|app|software|extensao|macros?|atualizacao|executavel)\b/g,
  },
  {
    id: 'pt.risky.transfer_money',
    group: 'risky_action',
    language: 'pt',
    weight: 15,
    regex: /\b(?:transfira|envie|faca|pague)\s+(?:o\s+|um\s+|uma\s+|a\s+)?(?:valor|quantia|dinheiro|pix|transferencia|ted|deposito|boleto|bitcoin|criptomoeda|cartoes?\s+presente|taxa)\b/g,
  },
  {
    id: 'en.credential.request_verb_noun',
    group: 'credential_request',
    language: 'en',
    weight: 30,
    regex: /\b(?:ask|asks|asking|send|sending|share|provide|enter|confirm|verify|reply|respond|submit|type|update|re-?enter|give|tell|forward)\b[^.!?;:\n,]{0,40}?\b(?:password|passcode|pin|otp|token|credentials?|cvv|codes?|login details)\b/g,
  },
  {
    id: 'en.credential.code_noun_phrase',
    group: 'credential_request',
    language: 'en',
    weight: 10,
    regex: /\b(?:verification|security|one-time|one time|access|login|confirmation|activation) (?:code|pin|password)\b/g,
  },
  {
    id: 'en.credential.sensitive_data_request',
    group: 'credential_request',
    language: 'en',
    weight: 20,
    regex: /\b(?:provide|provides|confirm|verify|send|share|enter|update|submit|give|type)\b[^.!?;:\n,]{0,40}?\b(?:bank details|banking details|bank account|account number|card number|routing number|social security number|sensitive information)\b/g,
  },
  {
    id: 'en.threat.account_restricted',
    group: 'threat',
    language: 'en',
    weight: 25,
    regex: /\byour (?:account|access|profile|card|data|subscription|mailbox|service) (?:will be|has been|have been|is being|was|is|are) (?:suspended|blocked|locked|closed|terminated|deleted|disabled|restricted|limited|cancell?ed|removed)\b/g,
  },
  {
    id: 'en.threat.account_will_be',
    group: 'threat',
    language: 'en',
    weight: 25,
    regex: /(?<!\b(?:your|my)\s)\b(?:account|access|mailbox|card) (?:will be|is going to be|is about to be|will get) (?:suspended|blocked|locked|closed|terminated|disabled|restricted|limited)\b/g,
  },
  {
    id: 'en.threat.legal_action',
    group: 'threat',
    language: 'en',
    weight: 20,
    regex: /\b(?:legal action|legal proceedings|lawsuit|criminal (?:charges|complaint|case)|arrest warrant|you will be (?:charged|fined|prosecuted|arrested|sued|reported)|you will lose access)\b/g,
  },
  {
    id: 'en.urgency.urgent_term',
    group: 'urgency',
    language: 'en',
    weight: 10,
    regex: /\b(?:urgent|urgently|immediately|right away|act now|last chance|final notice|final warning|time sensitive)\b/g,
  },
  {
    id: 'en.urgency.deadline',
    group: 'urgency',
    language: 'en',
    weight: 15,
    regex: /\b(?:today only|by today|within \d{1,3} (?:hours?|minutes?)|in \d{1,3} (?:hours?|minutes?)|expires? (?:today|tonight|soon))\b/g,
  },
  {
    id: 'en.secrecy.do_not_tell',
    group: 'secrecy',
    language: 'en',
    weight: 20,
    regex: /\b(?:do not|don't|dont) (?:tell|mention|discuss|share|inform) (?:anyone|anybody|your (?:bank|family|manager|colleagues|boss))\b|\bwithout (?:telling|informing|alerting) (?:anyone|your bank)\b/g,
  },
  {
    id: 'en.secrecy.keep_confidential',
    group: 'secrecy',
    language: 'en',
    weight: 20,
    regex: /\bkeep (?:this|it) between us\b|\bkeep (?:this|it|everything) (?:confidential|secret|private)\b/g,
  },
  {
    id: 'en.authority.self_role',
    group: 'authority',
    language: 'en',
    weight: 15,
    regex: /\b(?:i am|i'm|this is|we are|we're)\s+(?:the\s+|your\s+|a\s+)?(?:ceo|cfo|manager|director|president|it (?:department|team|support)|security team|fraud (?:department|team)|bank (?:representative|officer)|police (?:officer|investigator)|tax (?:authority|office)|compliance (?:team|department))\b/g,
  },
  {
    id: 'en.authority.institution_action',
    group: 'authority',
    language: 'en',
    weight: 15,
    regex: /\bthe\s+(?:bank|police|irs|tax office|it department|security team|fraud department)\s+(?:has|have)\s+(?:detected|flagged|identified|requested|required|determined|blocked)\b/g,
  },
  {
    id: 'en.authority.on_behalf',
    group: 'authority',
    language: 'en',
    weight: 15,
    regex: /\bon behalf of (?:the\s+)?(?:bank|police|irs|tax office|it department|security team|fraud department)\b/g,
  },
  {
    id: 'en.authority.it_team_reference',
    group: 'authority',
    language: 'en',
    weight: 10,
    regex: /\b(?:it department|security team|security department|fraud department|fraud team)\b/g,
  },
  {
    id: 'en.risky.click_link',
    group: 'risky_action',
    language: 'en',
    weight: 10,
    regex: /\b(?:click|tap|follow|open)\s+(?:here|the link|this link|the following link|below)\b/g,
  },
  {
    id: 'en.risky.run_file',
    group: 'risky_action',
    language: 'en',
    weight: 15,
    regex: /\b(?:download|install|enable|run|open)\s+(?:the\s+|this\s+|an?\s+|your\s+)?(?:attachment|file|app|application|program|software|extension|update|macros?|executable)\b/g,
  },
  {
    id: 'en.risky.transfer_money',
    group: 'risky_action',
    language: 'en',
    weight: 15,
    regex: /\b(?:transfer|send|pay|wire)\s+(?:the\s+|an?\s+|your\s+)?(?:money|funds|amount|bitcoin|crypto|cryptocurrency|gift cards?|payment|fee|tax|customs fee)\b/g,
  },
];

/**
 * Lexical cues that mark a sentence as educational, descriptive or a warning
 * rather than a direct request. A match whose sentence contains one of these
 * is reported as suppressed, not as a signal.
 */
export const EDUCATIONAL_CUE_PATTERN =
  /\b(?:exemplo|exemplos|example|examples|phishing|conscientizacao|awareness|treinamento|training|simulacao|simulation|simulated|educativo|educativa|educational|costumam|costuma|geralmente\s+pedem|usually\s+ask|often\s+ask|como\s+identificar|how\s+to\s+(?:spot|identify|recognize)|sinais\s+de\s+alerta|red\s+flags?)\b/;

/** Negation words that, within the same sentence and a short window, suppress a match. */
export const NEGATION_WORDS: ReadonlySet<string> = new Set([
  'nunca',
  'nao',
  'jamais',
  'nem',
  'never',
  'not',
  'dont',
  "don't",
  'wont',
  "won't",
  'cannot',
  "can't",
  'cant',
  'doesnt',
  "doesn't",
  'shouldnt',
  "shouldn't",
]);

/** Contrast words that end the negation window, so "nao se preocupe, mas confirme..." is not negated. */
export const NEGATION_BOUNDARY_WORDS: ReadonlySet<string> = new Set([
  'mas',
  'porem',
  'pero',
  'but',
  'however',
  'though',
  'although',
  'entretanto',
  'contudo',
]);
