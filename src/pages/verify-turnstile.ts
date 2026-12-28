export const prerender = false;

import type { APIRoute } from "astro";
import { callbackVersion, callbackText, callbackChoice } from "../lib/riley-request";
import { studentAgeGroups } from "../lib/class-help";
import { weeklySchedule } from "../data/schedule";

const transferSources = ["/kids-martial-arts/#transfer-inquiry", "/teens-adults-martial-arts/#transfer-inquiry"];
const trialClassHelpSource = "/29-trial/#help-find-a-class";
const classHelpSources = [
  "/kids-martial-arts/#class-inquiry",
  "/teens-adults-martial-arts/#class-inquiry",
  ...transferSources
];

// All ordinary website inquiries are saved straight to the existing Leads table.
// The $29 registration/payment endpoints remain separate and unchanged.
const LEADS_TABLE = "tblZCXEuRKXiPZlc7";
const FIELDS = {
  name: "fldmSRB8kxpMhjt5P",
  email: "fldSsUxNCyFjeWBPG",
  phone: "fldEzSs3SetvHjux5",
  program: "fldCgzqIPXX8nn4qu",
  notes: "fld26rGp1uVmo2N0C",
  source: "flddgq6iKdUzousLp",
  stage: "fldkn3uGcmQjOVUpV",
  firstLandingPage: "fld5pKyFIc2cHaBGY",
  acquisitionSource: "fldQRK5Sk4DviQPiA",
  acquisitionMedium: "fldoBSwtfIDnQBU4S",
  utmCampaign: "fld6kkeJbxMN5aAKx",
  originalReferrer: "fldUXoAZPEi4NPegv",
  welcomeEmailSent: "fldjb21fTjrI295aN"
} as const;

function json(data: object, status: number) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

function formText(form: FormData, key: string, maxLength: number): string {
  const raw = form.get(key);
  return typeof raw === "string" ? raw.trim().slice(0, maxLength) : "";
}

export const POST: APIRoute = async ({ request, locals }) => {
  const env = (locals as any).runtime?.env ?? {};

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ success: false, error: "Invalid request. Please refresh and try again." }, 400);
  }

  const token = formText(form, "cf-turnstile-response", 4096);
  const isClassHelp = formText(form, "inquiryType", 20) === "classHelp";
  const preferredContact = formText(form, "preferredContact", 254);
  const rawStudentAge = form.get("studentAge");
  const studentAge = typeof rawStudentAge === "string" && rawStudentAge.trim()
    ? Number(rawStudentAge)
    : NaN;
  const studentAgeGroup = formText(form, "studentAgeGroup", 40);
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const email = isClassHelp
    ? (emailPattern.test(preferredContact) ? preferredContact : "")
    : formText(form, "email", 254);
  const name = formText(form, "fullName", 140);
  const phone = isClassHelp ? (email ? "" : preferredContact) : formText(form, "phone", 40);
  // Only an explicit, optional, checked website opt-in counts as permission.
  const program = formText(form, "programInterest", 120);
  const comments = formText(form, "comments", 3000);
  const source = formText(form, "source", 500) || "/";
  // Reject legacy forms, old cached program selections and free-text inquiries
  // before any Airtable lead or automated follow-up is created.
  const womenOnlyProgram = /\b(?:women(?:['’]?s)?|womens|ladies|sanuces)\b/i.test(program);
  const womenOnlyInquiry = /\bsanuces\b|\b(?:women(?:['’]?s)?|womens|ladies)\s*(?:(?:self[\s-]*)?defen[cs]e|classes?|program|training)\b/i.test(comments);
  if (womenOnlyProgram || womenOnlyInquiry || /^\/womens-defense(?:\/|#|\?|$)/i.test(source)) {
    return json({ success: false, error: "Women's Self-Defense is handled directly by Coach Dana. No online inquiry or enrollment is available. Call (667) 335-9592." }, 400);
  }
  // A visitor's request is evidence for review. It never clears a contact hold or triggers a call.
  const digits = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const callbackRequested = form.has("rileyCallback");
  const site = new URL(request.url);
  if (callbackRequested && (
    !isClassHelp || source !== trialClassHelpSource || !name || email || !/^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ||
    site.protocol !== "https:" || !["burningtreemma.com", "www.burningtreemma.com"].includes(site.hostname) ||
    request.headers.get("Origin") !== site.origin ||
    ["fullName","preferredContact","source","inquiryType","rileyCallback"].some(k => form.getAll(k).length !== 1) ||
    form.get("rileyCallback") !== callbackVersion || String(form.get("preferredContact")).trim() !== phone ||
    String(form.get("fullName")).trim() !== name
  )) return json({success:false, error:"For Riley, enter your name and US callback number or leave the optional box unchecked for a human reply."},400);
  const requiresExactAge = isClassHelp && !classHelpSources.includes(source);
  const isTransfer = isClassHelp && transferSources.includes(source);
  const trainingExperience = formText(form, "trainingExperience", 140);
  const preferredDay = formText(form, "preferredDay", 20);
  // These fields are untrusted optional client metadata; trim to the CRM's
  // conservative lengths, never trust them for authorization or payment.
  const firstLandingPage = formText(form, "firstLandingPage", 160);
  const acquisitionSource = formText(form, "acquisitionSource", 80);
  const acquisitionMedium = formText(form, "acquisitionMedium", 80);
  const utmCampaign = formText(form, "utmCampaign", 120);
  const originalReferrer = formText(form, "originalReferrer", 160);

  if (!token) {
    return json({ success: false, error: "Please complete the security check and try again." }, 400);
  }
  // Some newsletter/product-interest forms request only an email; standard
  // inquiry forms require name and phone in the browser as well.
  if (isClassHelp) {
    const validPhone = /^[+()0-9. -]+$/.test(phone) && /^\d{10,15}$/.test(phone.replace(/\D/g, ""));
    if (requiresExactAge && !(studentAge >= 0 && studentAge <= 120)) {
      return json({ success: false, error: "Please enter the student’s age in years." }, 400);
    }
    if (!name || (!requiresExactAge && !studentAgeGroups.includes(studentAgeGroup)) || (!email && !validPhone)) {
      return json({ success: false, error: requiresExactAge
        ? "Please enter your name and an email address or callback number."
        : "Please enter your name, an email address or callback number, and the student's age group." }, 400);
    }
  } else if (!emailPattern.test(email) || (!name && !program) || (program !== "ChimpmanGi" && !phone)) {
    return json({ success: false, error: "Please complete all required fields correctly." }, 400);
  }

  if (isTransfer && (!trainingExperience || !(
    preferredDay === "Flexible" || weeklySchedule.some(({ day }) => day === preferredDay)
  ))) {
    return json({ success: false, error: "Please enter the student's current style or belt rank and select a preferred day." }, 400);
  }

  if (!env.TURNSTILE_SECRET_KEY || !env.AIRTABLE_API_TOKEN || !env.AIRTABLE_BASE_ID) {
    console.error("Website lead capture is missing server credentials");
    return json({ success: false, error: "The inquiry service is temporarily unavailable. Please call (410) 218-0894." }, 503);
  }

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        secret: String(env.TURNSTILE_SECRET_KEY),
        response: token
      })
    });
    if (!response.ok) throw new Error("Turnstile provider unavailable");
    const verification = await response.json() as { success?: boolean; hostname?: string };
    if (!verification.success || (callbackRequested && verification.hostname !== site.hostname)) {
      return json({ success: false, error: "Security verification failed. Please refresh and try again." }, 403);
    }
  } catch {
    return json({ success: false, error: "Security verification is temporarily unavailable. Please try again." }, 503);
  }

  const fields: Record<string, string | boolean> = {
    [FIELDS.name]: name || "Website inquiry",
    [FIELDS.source]: isClassHelp
      ? (requiresExactAge ? trialClassHelpSource : source)
      : (source.startsWith("/") ? source : "/"),
    [FIELDS.stage]: "New"
  };
  if (email) fields[FIELDS.email] = email;
  if (phone) fields[FIELDS.phone] = phone;
  if (isClassHelp) {
    const notes = [
      isTransfer ? "Experienced student inquiry" : "Class inquiry",
      requiresExactAge ? "Student age: " + studentAge + " years" : "Student age group: " + studentAgeGroup,
      "Preferred contact: " + (email ? "Email" : "Phone call")
    ];
    if (isTransfer) {
      notes.push("Current style or belt rank: " + trainingExperience, "Preferred training day: " + preferredDay);
    }
    if (callbackRequested) notes.push("Riley AI callback requested. Verify the separate permission record and all contact holds before any call.");
    fields[FIELDS.notes] = notes.join("\n");
  } else {
    if (program) fields[FIELDS.program] = program;
    if (comments) fields[FIELDS.notes] = comments;
  }
  if (firstLandingPage.startsWith("/")) fields[FIELDS.firstLandingPage] = firstLandingPage;
  if (acquisitionSource) fields[FIELDS.acquisitionSource] = acquisitionSource;
  if (acquisitionMedium) fields[FIELDS.acquisitionMedium] = acquisitionMedium;
  if (utmCampaign) fields[FIELDS.utmCampaign] = utmCampaign;
  if (originalReferrer) fields[FIELDS.originalReferrer] = originalReferrer;

  // Only acknowledge success after Airtable confirms creation. Do not forward
  // to the inactive Make webhook (which previously accepted but dropped leads).
  let savedRecordId = "";
  try {
    const response = await fetch(
      "https://api.airtable.com/v0/" + encodeURIComponent(String(env.AIRTABLE_BASE_ID)) + "/" + LEADS_TABLE,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.AIRTABLE_API_TOKEN,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ fields, typecast: false })
      }
    );
    if (!response.ok) {
      console.error("Website inquiry Airtable save failed", { status: response.status });
      return json({ success: false, error: "We couldn't save your request. Please try again or call (410) 218-0894." }, 502);
    }
    const saved = await response.json() as { id?: string };
    if (!saved.id || !/^rec[A-Za-z0-9]{14}$/.test(saved.id)) {
      console.error("Website inquiry save returned no valid record ID");
      return json({ success: false, error: "We couldn't confirm your request. Please call (410) 218-0894." }, 502);
    }
    savedRecordId = saved.id;
  } catch {
    console.error("Website inquiry Airtable request failed");
    return json({ success: false, error: "We couldn't send your request. Please try again or call (410) 218-0894." }, 502);
  }

  // Mirror class-finder inquiries into the dedicated interest tracker while
  // retaining the original Leads record as the source for all existing follow-ups.
  // Failure of this secondary write must not turn an accepted lead into a
  // submission error (which could encourage the visitor to submit duplicates).
  let interestId = "";
  if (isClassHelp) {
    const interestFields: Record<string, string | number | string[]> = {
      "fld4kvkHaVK1wcoxc": name,
      "fldyWYjjHO0x6j0U0": source === trialClassHelpSource
        ? "Website — Help Me Find a Class"
        : "Website — Other Class Inquiry",
      "fldfqKKa5J94gaULh": "Follow-Up Needed",
      "fldytiHBSnpp5a3zF": email ? "Email" : "Phone Call",
      "fldobSgrHGWQq8Xce": [savedRecordId],
      "fldqdU0qc3azamJe5": [
        "Submitted through the website class inquiry form.",
        "Page: " + (source.startsWith("/") ? source : "/"),
        requiresExactAge ? "Student age: " + studentAge + " years" : "Student age group: " + studentAgeGroup,
        callbackRequested ? "Riley AI callback requested. Permission and hold checks pending." : "",
        isTransfer ? "Training experience: " + trainingExperience : "",
        isTransfer ? "Preferred day: " + preferredDay : ""
      ].filter(Boolean).join("\n")
    };
    if (email) interestFields["fldeuGky4Xjfgd0pG"] = email;
    if (phone) interestFields["flddZHBViNIgIf54R"] = phone;
    if (requiresExactAge) interestFields["fld7Qb93CShhDvu90"] = studentAge;
    try {
      const interestResponse = await fetch(
        "https://api.airtable.com/v0/" + encodeURIComponent(String(env.AIRTABLE_BASE_ID)) + "/tblMJMwrSasASZtk6",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + env.AIRTABLE_API_TOKEN,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ fields: interestFields, typecast: false })
        }
      );
      if (interestResponse.ok && callbackRequested) {
        const linked = await interestResponse.json() as { id?: string };
        if (linked.id && /^rec[A-Za-z0-9]{14}$/.test(linked.id)) interestId = linked.id;
      }
      if (!interestResponse.ok) {
        console.warn("Class interest tracker save failed", { status: interestResponse.status });
      }
    } catch {
      console.warn("Class interest tracker unavailable; main CRM lead was saved");
    }
  }

  if (callbackRequested) {
    let callbackSaved = false;
    if (interestId && env.BT_RILEY_CALLBACKS && env.AIRTABLE_BASE_ID === "apptGRToJEGKv0NDa") {
      try {
        // Bind the two saved records, adult name and number without copying contact details into D1.
        const identity = JSON.stringify([savedRecordId, interestId, name, "+1" + digits]);
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
        const fingerprint = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
        const result = await env.BT_RILEY_CALLBACKS.prepare(
          "INSERT INTO bt_callback_requests(lead_id,interest_id,identity_digest,source,wording_version,wording) VALUES(?,?,?,?,?,?)"
        ).bind(savedRecordId, interestId, fingerprint, site.origin + trialClassHelpSource, callbackVersion, callbackText + " " + callbackChoice).run();
        callbackSaved = result?.success === true && result.meta?.changes === 1;
      } catch {
        console.warn("Riley request evidence unavailable. Keep on hold.");
      }
    }
    return json({success:true,callbackSaved},200);
  }
  // David reviews exact outgoing messages separately through the authorized Brevo workflow.
  // A saved lead stays available for review. Do not send automatically or mark a message sent.
  return json({ success: true }, 200);
};
