// The pages' behaviour. No library, no tracking, no third-party script except
// Cloudflare Turnstile on the sign-up page.
"use strict";

const $ = (id) => document.getElementById(id);
const page = document.body.dataset.page;

/** Sends JSON to this service and returns its JSON answer; throws the service's own sentence on a refusal. */
async function send(path, body) {
  const response = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: body === undefined ? {} : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error || "Something went wrong. Try again in a minute."), { status: response.status });
  return answer;
}

function showError(error) {
  $("error").textContent = error ? error.message : "";
}

/** Runs the work of a button or form once, with the control disabled meanwhile and any error shown. */
async function during(control, work) {
  control.disabled = true;
  showError(null);
  try {
    await work();
  } catch (error) {
    showError(error);
  } finally {
    control.disabled = false;
  }
}

const number = (value) => Number(value).toLocaleString("en");

// ---------- sign-up and sign-in: an address, then the code mailed to it ----------

function emailThenCode(purpose, onCode) {
  const emailStep = $("email-step");
  const codeStep = $("code-step");
  let email = "";
  let turnstile = "";
  let widget;

  if (purpose === "sign-up") {
    // The person check. Its answer is sent along with the request for a code.
    send("/api/config").then(({ turnstileSiteKey }) => {
      const draw = () => (widget = window.turnstile.render("#check", { sitekey: turnstileSiteKey, callback: (token) => (turnstile = token) }));
      if (window.turnstile) draw();
      else window.addEventListener("load", draw);
    });
  }

  emailStep.addEventListener("submit", (event) => {
    event.preventDefault();
    during(emailStep.querySelector("button"), async () => {
      email = $("email").value.trim();
      try {
        await send("/api/code", { email, purpose, turnstile });
      } finally {
        // A Turnstile answer works once.
        if (widget !== undefined) window.turnstile.reset(widget);
        turnstile = "";
      }
      $("sent-to").textContent = email;
      emailStep.hidden = true;
      codeStep.hidden = false;
      $("code").focus();
    });
  });

  codeStep.addEventListener("submit", (event) => {
    event.preventDefault();
    during(codeStep.querySelector("button[type=submit]"), () => onCode(email, $("code").value.trim()));
  });

  $("back").addEventListener("click", () => {
    showError(null);
    $("code").value = "";
    codeStep.hidden = true;
    emailStep.hidden = false;
    $("email").focus();
  });
}

if (page === "sign-up") {
  emailThenCode("sign-up", async (email, code) => {
    const answer = await send("/api/checkout", { email, code });
    if (answer.signIn) {
      $("code-step").hidden = true;
      $("already").hidden = false;
    } else {
      // Polar's payment page.
      location.assign(answer.url);
    }
  });
}

if (page === "sign-in") {
  emailThenCode("sign-in", async (email, code) => {
    await send("/api/sign-in", { email, code });
    location.assign("/account");
  });
}

// ---------- after the payment ----------

if (page === "welcome") {
  const checkout = new URLSearchParams(location.search).get("checkout_id");
  const done = () => ($("status").textContent = "Your account is ready. Thank you.");
  if (checkout) send("/api/checkout-done", { checkout_id: checkout }).then(done, done);
  else done();
}

// ---------- the account ----------

if (page === "account") {
  const meter = (used, limit, text, bar, label) => {
    $(text).textContent = `${label}: ${number(used)} of ${number(limit)} tokens`;
    $(bar).style.width = `${Math.min(100, (used / limit) * 100)}%`;
  };

  send("/api/account").then(
    (account) => {
      $("email").textContent = account.email;
      $("state").textContent = account.paid ? "Your subscription is running." : "Your subscription has ended. The AI features in OpenWren are off for this account.";
      $("billing").hidden = false;
      $("restart").hidden = account.paid;
      if (!account.paid) $("billing").classList.remove("primary");
      meter(account.usedToday, account.dailyLimit, "today-text", "today-bar", "Today");
      meter(account.usedThisWeek, account.weeklyLimit, "week-text", "week-bar", "Last 7 days");
      $("loading").hidden = true;
      $("account").hidden = false;
    },
    () => location.assign("/sign-in"),
  );

  $("billing").addEventListener("click", (event) => during(event.currentTarget, async () => location.assign((await send("/api/portal", {})).url)));
  $("sign-out").addEventListener("click", (event) =>
    during(event.currentTarget, async () => {
      await send("/api/sign-out", {});
      location.assign("/");
    }),
  );
  $("everywhere").addEventListener("click", (event) =>
    during(event.currentTarget, async () => {
      await send("/api/sign-out-everywhere", {});
      location.assign("/sign-in");
    }),
  );
  $("delete").addEventListener("click", (event) =>
    during(event.currentTarget, async () => {
      await send("/api/code", { email: $("email").textContent, purpose: "sign-in" });
      $("delete-start").hidden = true;
      $("delete-confirm").hidden = false;
      $("delete-code").focus();
    }),
  );
  $("delete-confirm").addEventListener("submit", (event) => {
    event.preventDefault();
    during(event.currentTarget.querySelector("button"), async () => {
      await send("/api/delete", { code: $("delete-code").value.trim() });
      location.assign("/");
    });
  });
}
