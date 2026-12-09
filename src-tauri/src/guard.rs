//! What may leave this computer for a model, decided here and nowhere else.
//!
//! Three steps, all on this computer and all without a model: a message may be held
//! back whole (`held_back`), its text is cut down to what its sender wrote (`trim`),
//! and personal details in it are replaced by placeholders (`Mask`). The rules always
//! apply; there is no setting that switches them off.

use std::sync::OnceLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// A pattern compiled the first time it is needed.
macro_rules! pattern {
    ($name:ident, $text:expr) => {
        fn $name() -> &'static Regex {
            static CELL: OnceLock<Regex> = OnceLock::new();
            CELL.get_or_init(|| Regex::new($text).unwrap())
        }
    };
}

/// One entry of the user's never-send list (the "ai_never_send" setting).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Never {
    /// A full address, lowercased.
    Sender(String),
    /// A domain without the "@"; its subdomains are covered too.
    Domain(String),
    /// A folder, by id.
    Folder(i64),
    /// Every message of an account, by id.
    Account(i64),
}

/// What the rules need to know about one message.
pub struct Mail<'a> {
    pub from_address: &'a str,
    pub account_id: i64,
    pub folder_id: i64,
    pub subject: &'a str,
    pub plain: &'a str,
    /// MIME types of its attached files.
    pub attachment_types: &'a [String],
    /// True when the receiving server's sender checks failed, or the interface shows a warning on it.
    pub warned: bool,
}

pattern!(
    codes,
    r"(?i)\b((verification|security|login|log-in|sign-in|sign in|one-time|one time|confirmation|authentication|access) code|one[- ]time pass(word|code)|otp|2fa|two[- ]factor|(reset|change) (your |my )?password|password reset|best[äa]tigungscode|sicherheitscode|passwort zur[üu]cksetzen|code de (v[ée]rification|s[ée]curit[ée]|confirmation)|r[ée]initialis\w+ (de )?(votre |le )?mot de passe)\b"
);

/// Why this message must not be sent to a model, as a sentence for the user. None when it may be.
pub fn held_back(mail: &Mail, never: &[Never]) -> Option<String> {
    let address = mail.from_address.trim().to_lowercase();
    let domain = address.split_once('@').map(|(_, d)| d).unwrap_or_default();
    for entry in never {
        let listed = match entry {
            Never::Sender(sender) => (*sender == address).then(|| address.clone()),
            Never::Domain(blocked) => (!domain.is_empty() && (domain == blocked || domain.ends_with(&format!(".{blocked}")))).then(|| blocked.clone()),
            Never::Folder(id) => (*id == mail.folder_id).then(|| "This folder".to_string()),
            Never::Account(id) => (*id == mail.account_id).then(|| "This account".to_string()),
        };
        if let Some(what) = listed {
            return Some(format!("{what} is on your never-send list, so AI features are disabled."));
        }
    }
    if mail.plain.contains("-----BEGIN PGP MESSAGE-----") || mail.attachment_types.iter().any(|t| matches!(t.to_lowercase().as_str(), "application/pkcs7-mime" | "application/x-pkcs7-mime" | "application/pgp-encrypted")) {
        return Some("This message is encrypted, so AI features are disabled.".into());
    }
    // A code is only worth something for a few minutes, but the mail that carries it should not travel at all.
    let start: String = mail.plain.chars().take(2000).collect();
    if codes().is_match(mail.subject) || codes().is_match(&start) {
        return Some("This message holds a sign-in code or a password reset, so AI features are disabled.".into());
    }
    if mail.warned {
        return Some("This message carries a warning, so AI features are disabled.".into());
    }
    None
}

/// True when the account's own mail server (`server`) checked the sender and a check failed.
/// Results written by another server count for nothing, as in `parse::sender_confirmed`.
pub fn sender_check_failed(auth: &str, server: Option<&str>) -> bool {
    let result = |key: &str| auth.split(';').find_map(|part| part.strip_prefix(key)?.strip_prefix('='));
    match (server, result("id")) {
        (Some(server), Some(id)) if id == server => {}
        _ => return false,
    }
    ["dmarc", "dkim", "spf"].iter().any(|check| result(check) == Some("fail"))
}

pattern!(quote_start, r"(?i)^(on .{5,200} wrote:|am .{5,200} schrieb.{0,80}:|le .{5,200} a [ée]crit ?:|-{2,} ?(original message|urspr[üu]ngliche nachricht|message d'origine) ?-{2,}|_{10,})$");

/// The text its sender wrote: without the quoted earlier messages and without the signature.
pub fn trim(plain: &str) -> String {
    let mut kept: Vec<&str> = Vec::new();
    for line in plain.lines() {
        let text = line.trim_end();
        // "-- " alone on a line starts a signature; everything after a quote header is history.
        if text == "--" || line == "-- " || quote_start().is_match(text.trim_start()) {
            break;
        }
        if text.trim_start().starts_with('>') {
            continue;
        }
        // Keep at most one empty line in a row.
        if text.is_empty() && kept.last().map_or(true, |last| last.is_empty()) {
            continue;
        }
        kept.push(text);
    }
    while kept.last().is_some_and(|last| last.is_empty()) {
        kept.pop();
    }
    // Most signatures have no "-- " line: they follow a closing phrase. The closing line stays;
    // the name, title, phone and address under it go. Only near the end, so a "Thanks" in the
    // middle of a long message cuts nothing.
    let near_end = kept.len().saturating_sub(SIGNATURE_LINES);
    // The whole line must be the closing (with at most a short name after it), and the last such
    // line counts: "Thanks for the update." followed by a question is a sentence, not a closing.
    if let Some(closing) = (near_end..kept.len()).rev().find(|&i| kept[i].chars().count() <= 40 && closing_phrase().is_match(kept[i].trim())) {
        kept.truncate(closing + 1);
    }
    kept.join("\n")
}

/// A closing phrase counts as the start of a signature only this close to the end of a message.
const SIGNATURE_LINES: usize = 12;

pattern!(
    closing_phrase,
    r"(?i)^((best|kind|warm|kindest|many) (regards|wishes|thanks)|best|regards|thanks( a lot| again| in advance)?|thank you( very much)?|cheers|sincerely|yours (sincerely|truly|faithfully)|all the best|mit (freundlichen|besten|herzlichen) gr[üu](ß|ss)en|(freundliche|viele|liebe|beste|herzliche|sch[öo]ne) gr[üu](ß|ss)e|gruss|gru[ßs]|mfg|vielen dank|danke|(bien )?cordialement|bien [àa] vous|(meilleures |sinc[èe]res )?salutations|merci( beaucoup| d'avance)?)\b[\s,.!]*(?-i:[\p{Lu}][\p{L}.'’-]*(?: [\p{Lu}][\p{L}.'’-]*)?)?[\s,.!]*$"
);

pattern!(link, r"https?://[^\s<>\x22')\]]+");
pattern!(email, r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+");
pattern!(iban, r"\b[A-Z]{2}\d{2}( ?[A-Z0-9]{4}){2,7}( ?[A-Z0-9]{1,3})?\b");
pattern!(card, r"\b\d([ -]?\d){12,18}\b");
// A national number is written with spaces, slashes or dashes. Dots are left out, so a date such as 02.11.2026 is not taken for one.
pattern!(phone, r"(\+|\b00)\d[\d ()./-]{6,18}\d\b|\(?\b0\d{1,4}\)?[ /-]\d{2,4}([ /-]\d{2,4}){1,3}\b");

/// True for a number that passes the check every payment card number passes.
fn luhn(number: &str) -> bool {
    let digits: Vec<u32> = number.chars().filter_map(|c| c.to_digit(10)).collect();
    let sum: u32 = digits.iter().rev().enumerate().map(|(i, &d)| if i % 2 == 1 { if d * 2 > 9 { d * 2 - 9 } else { d * 2 } } else { d }).sum();
    digits.len() >= 13 && sum % 10 == 0
}

/// Words that open the name of many senders ("The Stripe Team", "Info") and are no one's name.
const NOT_NAMES: &[&str] = &[
    "The", "Team", "Support", "Service", "Services", "Customer", "Info", "News", "Newsletter", "Sales", "Billing", "Security", "Account", "Accounts", "Notification", "Notifications", "Alert", "Alerts", "Help", "Mail", "Via", "And", "From", "Dear", "Hello", "Reply", "Noreply", "Admin",
    "Office", "Contact", "Der", "Die", "Das", "Und", "Von", "Herr", "Frau", "Kundenservice", "Les", "Des", "Une", "Monsieur", "Madame", "Equipe", "EMAIL", "PHONE", "IBAN", "CARD", "NAME",
];

/// Countries a number written without a country code is checked against, after those the request itself points to.
const REGIONS: &[&str] = &["CH", "DE", "FR", "IT", "AT", "GB", "US"];

/// True when `candidate` is a real phone number: of any country with a country code, else of one of `regions`.
fn real_phone(candidate: &str, regions: &[phonenumber::country::Id]) -> bool {
    let valid = |region, text: &str| phonenumber::parse(region, text).map(|number| number.is_valid()).unwrap_or(false);
    match candidate.trim() {
        text if text.starts_with('+') => valid(None, text),
        text if text.starts_with("00") => valid(None, &format!("+{}", &text[2..])),
        text => regions.iter().any(|region| valid(Some(*region), text)),
    }
}

/// Replaces personal details by placeholders such as "[EMAIL_1]", and puts them back.
/// One mask serves a whole request, so the same address gets the same placeholder in
/// every message.
///
/// Three ways of finding, none of them a model: patterns for email addresses, bank accounts
/// and card numbers; the `phonenumber` crate, which says whether digits are a real phone
/// number; and the names the mailbox already knows, searched as whole words. A name nobody
/// wrote under is not found, and a name that is also a word ("Mark") is hidden wherever it
/// stands capitalised. Both only change what the model sees: the answer is put back exactly.
#[derive(Debug, Default)]
pub struct Mask {
    /// (placeholder, the text it stands for), in the order found.
    hidden: Vec<(String, String)>,
    /// The words of the names to hide.
    names: Vec<String>,
    /// Countries a number without a country code may belong to, most likely first.
    regions: Vec<phonenumber::country::Id>,
}

impl Mask {
    /// Hide these names too. Anything may be passed that holds names, such as a "Name <address>" list:
    /// every word that starts with a capital letter and has three letters or more is taken.
    pub fn add_names<S: AsRef<str>>(&mut self, names: impl IntoIterator<Item = S>) {
        for name in names {
            for word in name.as_ref().split(|c: char| !c.is_alphabetic()) {
                let capital = word.chars().next().is_some_and(char::is_uppercase);
                if capital && word.chars().count() >= 3 && !NOT_NAMES.contains(&word) && !self.names.iter().any(|known| known == word) {
                    self.names.push(word.to_string());
                }
            }
        }
    }

    /// Take the country endings of these addresses (".ch", ".de") as likely countries of a phone number.
    pub fn add_regions<S: AsRef<str>>(&mut self, addresses: impl IntoIterator<Item = S>) {
        for address in addresses {
            let ending = address.as_ref().rsplit('.').next().unwrap_or_default().to_uppercase();
            let ending = if ending == "UK" { "GB".to_string() } else { ending };
            if let Ok(region) = ending.parse::<phonenumber::country::Id>() {
                if ending.len() == 2 && !self.regions.contains(&region) {
                    self.regions.push(region);
                }
            }
        }
    }

    /// The details hidden so far: (placeholder, what it stands for).
    pub fn hidden(&self) -> &[(String, String)] {
        &self.hidden
    }

    /// `text` with the known names hidden, as whole words and with their capitals.
    fn hide_names(&mut self, text: &str) -> String {
        if self.names.is_empty() {
            return text.to_string();
        }
        let Ok(finder) = aho_corasick::AhoCorasick::builder().match_kind(aho_corasick::MatchKind::LeftmostLongest).build(&self.names) else {
            return text.to_string();
        };
        let letter_at = |at: Option<char>| at.is_some_and(char::is_alphanumeric);
        let mut out = String::with_capacity(text.len());
        let mut copied = 0;
        for found in finder.find_iter(text) {
            // "Rose" inside "Rosenheim" is not the name.
            if letter_at(text[..found.start()].chars().next_back()) || letter_at(text[found.end()..].chars().next()) {
                continue;
            }
            out.push_str(&text[copied..found.start()]);
            out.push_str(&self.placeholder("NAME", &text[found.start()..found.end()]));
            copied = found.end();
        }
        out.push_str(&text[copied..]);
        out
    }

    fn placeholder(&mut self, label: &str, value: &str) -> String {
        if let Some((placeholder, _)) = self.hidden.iter().find(|(p, v)| v == value && p.starts_with(&format!("[{label}_"))) {
            return placeholder.clone();
        }
        let number = self.hidden.iter().filter(|(p, _)| p.starts_with(&format!("[{label}_"))).count() + 1;
        let placeholder = format!("[{label}_{number}]");
        self.hidden.push((placeholder.clone(), value.to_string()));
        placeholder
    }

    /// `text` with email addresses, bank accounts, card numbers, phone numbers and known names hidden.
    pub fn hide(&mut self, text: &str) -> String {
        // What follows the "?" of a link is of no use to a model, and is where mailings put
        // the codes that say who clicked. It is cut and not put back.
        let text = &link()
            .replace_all(text, |found: &regex::Captures| match found[0].split_once('?') {
                // A comma or full stop right after the link belongs to the sentence, not to the link.
                Some((address, rest)) => format!("{address}{}", &rest[rest.trim_end_matches(['.', ',', ';', ':', '!']).len()..]),
                None => found[0].to_string(),
            })
            .into_owned();
        let regions: Vec<phonenumber::country::Id> = self.regions.iter().copied().chain(REGIONS.iter().filter_map(|region| region.parse().ok())).collect();
        // Addresses first: the digits in them must not be taken for a phone number.
        let text = email().replace_all(text, |found: &regex::Captures| self.placeholder("EMAIL", &found[0])).into_owned();
        let text = iban().replace_all(&text, |found: &regex::Captures| self.placeholder("IBAN", &found[0])).into_owned();
        let text = card().replace_all(&text, |found: &regex::Captures| if luhn(&found[0]) { self.placeholder("CARD", &found[0]) } else { found[0].to_string() }).into_owned();
        // The pattern only finds what could be a number; the phone library says whether it is one.
        let text = phone().replace_all(&text, |found: &regex::Captures| if real_phone(&found[0], &regions) { self.placeholder("PHONE", &found[0]) } else { found[0].to_string() }).into_owned();
        self.hide_names(&text)
    }

    /// A model's answer with the real details back in place of their placeholders.
    pub fn show(&self, text: &str) -> String {
        self.hidden.iter().fold(text.to_string(), |text, (placeholder, value)| text.replace(placeholder, value))
    }

    /// How many details were hidden.
    pub fn count(&self) -> usize {
        self.hidden.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mail<'a>(from: &'a str, subject: &'a str, plain: &'a str) -> Mail<'a> {
        Mail { from_address: from, account_id: 1, folder_id: 10, subject, plain, attachment_types: &[], warned: false }
    }

    #[test]
    fn the_never_send_list_covers_senders_domains_folders_and_accounts() {
        let m = mail("Statements@Mail.MyBank.example", "Your statement", "Dear customer");
        assert!(held_back(&m, &[]).is_none());
        assert!(held_back(&m, &[Never::Sender("statements@mail.mybank.example".into())]).is_some());
        assert!(held_back(&m, &[Never::Domain("mybank.example".into())]).unwrap().starts_with("mybank.example is on your never-send list"));
        assert!(held_back(&m, &[Never::Domain("bank.example".into())]).is_none(), "another domain that only ends the same way");
        assert!(held_back(&m, &[Never::Folder(10)]).is_some());
        assert!(held_back(&m, &[Never::Folder(11), Never::Account(2)]).is_none());
        assert!(held_back(&m, &[Never::Account(1)]).is_some());
    }

    #[test]
    fn sign_in_codes_and_password_resets_are_held_back() {
        assert!(held_back(&mail("a@b.example", "Your verification code", ""), &[]).is_some());
        assert!(held_back(&mail("a@b.example", "Hello", "Use 482913 as your one-time password."), &[]).is_some());
        assert!(held_back(&mail("a@b.example", "Reset your password", ""), &[]).is_some());
        assert!(held_back(&mail("a@b.example", "Ihr Bestätigungscode", ""), &[]).is_some());
        assert!(held_back(&mail("a@b.example", "Code de vérification", ""), &[]).is_some());
        assert!(held_back(&mail("a@b.example", "The dress code for Friday", "Come as you are."), &[]).is_none());
    }

    #[test]
    fn encrypted_and_warned_mail_is_held_back() {
        assert!(held_back(&mail("a@b.example", "Hi", "-----BEGIN PGP MESSAGE-----\nabc"), &[]).is_some());
        let types = ["application/pkcs7-mime".to_string()];
        assert!(held_back(&Mail { attachment_types: &types, ..mail("a@b.example", "Hi", "") }, &[]).is_some());
        assert!(held_back(&Mail { warned: true, ..mail("a@b.example", "Hi", "") }, &[]).is_some());
    }

    #[test]
    fn a_failed_check_counts_only_from_the_accounts_own_server() {
        assert!(sender_check_failed("id=mx.example.com;spf=pass;dkim=pass;dmarc=fail", Some("mx.example.com")));
        assert!(!sender_check_failed("id=mx.example.com;spf=pass;dkim=pass;dmarc=pass", Some("mx.example.com")));
        assert!(!sender_check_failed("id=evil.example;dmarc=fail", Some("mx.example.com")));
        assert!(!sender_check_failed("id=mx.example.com;dmarc=fail", None));
    }

    #[test]
    fn trim_keeps_what_the_sender_wrote() {
        let plain = "Hi Katy,\n\n\n\nSounds good.\n> an old line\n\nOn Mon, 2 Nov 2026 at 08:02, Katy <katy@example.com> wrote:\n> Shall we meet?\n";
        assert_eq!(trim(plain), "Hi Katy,\n\nSounds good.");
        assert_eq!(trim("Thanks.\n-- \nLaurence\nHead of Finance"), "Thanks.");
        assert_eq!(trim("Danke.\n\nAm 02.11.2026 um 08:02 schrieb Katy:\n> Hallo"), "Danke.");
        assert_eq!(trim("Merci.\n-----Original Message-----\nFrom: x"), "Merci.");
    }

    #[test]
    fn masking_hides_details_and_puts_them_back() {
        let mut mask = Mask::default();
        let hidden = mask.hide("Send it to laurence@contoso.example or call +41 44 123 45 67. Refunds go to CH93 0076 2011 6238 5295 7, card 4111 1111 1111 1111. Copy laurence@contoso.example.");
        assert_eq!(hidden, "Send it to [EMAIL_1] or call [PHONE_1]. Refunds go to [IBAN_1], card [CARD_1]. Copy [EMAIL_1].");
        assert_eq!(mask.count(), 4);
        assert_eq!(mask.show("Write to [EMAIL_1], not to [EMAIL_2]."), "Write to laurence@contoso.example, not to [EMAIL_2].");
    }

    #[test]
    fn a_phone_number_is_hidden_only_when_it_is_a_real_one() {
        let mut mask = Mask::default();
        assert_eq!(mask.hide("Zurich +41 44 668 18 00, Berlin 0049 30 901820, New York +1 212 555 0123."), "Zurich [PHONE_1], Berlin [PHONE_2], New York [PHONE_3].");
        let untouched = "Order 0000 000 000, reference +00 000 000 000.";
        assert_eq!(mask.hide(untouched), untouched);
        // Without a country code, the country of the people in the request is tried first.
        let mut mask = Mask::default();
        mask.add_regions(["anna@firma.se"]);
        assert_eq!(mask.hide("Ring 08-123 456 78."), "Ring [PHONE_1].");
    }

    #[test]
    fn known_names_are_hidden_as_whole_words_and_put_back() {
        let mut mask = Mask::default();
        mask.add_names(["Laurence Gilbertson <laurence@contoso.example>", "The Stripe Team", "Katy"]);
        let hidden = mask.hide("Hi Katy, Laurence Gilbertson of Laurenceville asked the team. laurence said: write to laurence@contoso.example. The Stripe payout is late.");
        assert_eq!(hidden, "Hi [NAME_1], [NAME_2] [NAME_3] of Laurenceville asked the team. laurence said: write to [EMAIL_1]. The [NAME_4] payout is late.");
        assert_eq!(mask.show("Hi [NAME_2],\n\nThanks.\n\n[NAME_1]"), "Hi Laurence,\n\nThanks.\n\nKaty");
        assert_eq!(mask.hidden().len(), 5);
    }

    #[test]
    fn a_signature_after_a_closing_phrase_is_cut() {
        let plain = "Hello,\n\nPlease send the reports by Friday.\n\nBest regards,\nLaurence Gilbertson\nHead of Finance\n+41 44 668 18 00\nBahnhofstrasse 1, Zurich";
        assert_eq!(trim(plain), "Hello,\n\nPlease send the reports by Friday.\n\nBest regards,");
        assert_eq!(trim("Hallo,\n\nanbei die Zahlen.\n\nMit freundlichen Grüssen\nAnna Muster\nBuchhaltung"), "Hallo,\n\nanbei die Zahlen.\n\nMit freundlichen Grüssen");
        assert_eq!(trim("Bonjour,\n\nvoici le document.\n\nCordialement,\nMarc"), "Bonjour,\n\nvoici le document.\n\nCordialement,");
        // A sentence that only starts like a closing, and a closing far from the end, cut nothing.
        let long = format!("Thanks for the update, I will read it tonight.\n{}", "More text.\n".repeat(20));
        assert_eq!(trim(&long), long.trim_end());
        assert_eq!(trim("Thanks for sending this over so quickly, much appreciated.\nSee you Monday."), "Thanks for sending this over so quickly, much appreciated.\nSee you Monday.");
        // A short mail that opens with thanks keeps its question.
        assert_eq!(trim("Hi Anna,\n\nThanks for the update.\nCould you send the invoice by Friday?\n\nBest,\nTom"), "Hi Anna,\n\nThanks for the update.\nCould you send the invoice by Friday?\n\nBest,");
        assert_eq!(trim("Hi,\nThanks!\nCould you send it?\nBest,\nTom\nSales"), "Hi,\nThanks!\nCould you send it?\nBest,");
        assert_eq!(trim("Hi,\nthanks for this\nCould you send it?"), "Hi,\nthanks for this\nCould you send it?");
        // A closing with a name on the same line still counts.
        assert_eq!(trim("Hi,\nAll good.\nCheers, Tom\n+41 44 000 00 00"), "Hi,\nAll good.\nCheers, Tom");
    }

    #[test]
    fn a_link_loses_what_follows_its_question_mark() {
        let mut mask = Mask::default();
        let hidden = mask.hide("See https://www.linkedin.com/comm/jobs/view/4012?trk=eml-jobs&refId=ab%3D%3D&user=katy@example.com, or (https://example.com/a?b=1). Plain: https://example.com/path#part and http://x.example/?");
        assert_eq!(hidden, "See https://www.linkedin.com/comm/jobs/view/4012, or (https://example.com/a). Plain: https://example.com/path#part and http://x.example/");
        assert_eq!(mask.hidden().len(), 0, "the address inside the link went with the rest of it");
        assert_eq!(mask.hide("Is it ready? Write to anna@example.org."), "Is it ready? Write to [EMAIL_1].");
    }

    #[test]
    fn masking_leaves_ordinary_numbers_alone() {
        let mut mask = Mask::default();
        let text = "Invoice 2026-11-24, due 02.12.2026, for 1,240.00 euros, order 1234567890123456, room 12.";
        assert_eq!(mask.hide(text), text);
        assert_eq!(mask.hide("Ring 044 123 45 67 tomorrow."), "Ring [PHONE_1] tomorrow.");
    }
}
