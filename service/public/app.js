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

/** Six boxes that behave as one field: typing moves on, Backspace moves back, a pasted code fills them all. */
function codeBoxes(onFull) {
  const boxes = [...document.querySelectorAll("#digits .digit")];
  const value = () => boxes.map((box) => box.value).join("");
  const fill = (text, from) => {
    const digits = text.replace(/\D/g, "").slice(0, boxes.length - from);
    [...digits].forEach((digit, i) => (boxes[from + i].value = digit));
    boxes[Math.min(from + digits.length, boxes.length - 1)].focus();
    if (value().length === boxes.length) onFull();
  };
  boxes.forEach((box, i) => {
    box.addEventListener("input", () => {
      const typed = box.value;
      box.value = "";
      fill(typed, i);
    });
    box.addEventListener("keydown", (event) => {
      if (event.key === "Backspace" && !box.value && i > 0) {
        boxes[i - 1].value = "";
        boxes[i - 1].focus();
      }
    });
    box.addEventListener("paste", (event) => {
      event.preventDefault();
      fill(event.clipboardData.getData("text"), 0);
    });
  });
  return {
    value,
    clear() {
      boxes.forEach((box) => (box.value = ""));
      boxes[0].focus();
    },
  };
}

function emailThenCode(purpose, onCode) {
  const emailStep = $("email-step");
  const codeStep = $("code-step");
  let email = "";
  let turnstile = "";
  let widget;
  let countdown;

  if (purpose === "sign-up") {
    // The person check. Its answer is sent along with the request for a code.
    send("/api/config").then(({ turnstileSiteKey }) => {
      const draw = () => (widget = window.turnstile.render("#check", { sitekey: turnstileSiteKey, callback: (token) => (turnstile = token) }));
      if (window.turnstile) draw();
      else window.addEventListener("load", draw);
    });
  }

  /** The service mails one address at most once a minute; the page counts that minute down. */
  function startCountdown() {
    let left = 60;
    clearInterval(countdown);
    $("resend").hidden = true;
    $("resend-wait").hidden = false;
    const show = () => ($("resend-time").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`);
    show();
    countdown = setInterval(() => {
      left -= 1;
      show();
      if (left <= 0) {
        clearInterval(countdown);
        $("resend-wait").hidden = true;
        $("resend").hidden = false;
      }
    }, 1000);
  }

  async function askForCode() {
    try {
      await send("/api/code", { email, purpose, turnstile });
    } finally {
      // A Turnstile answer works once.
      if (widget !== undefined) window.turnstile.reset(widget);
      turnstile = "";
    }
    startCountdown();
  }

  const submitCode = () => during(codeStep.querySelector("button[type=submit]"), () => onCode(email, boxes.value()).catch((error) => (boxes.clear(), Promise.reject(error))));
  const boxes = codeBoxes(submitCode);

  emailStep.addEventListener("submit", (event) => {
    event.preventDefault();
    during(emailStep.querySelector("button"), async () => {
      email = $("email").value.trim();
      await askForCode();
      $("sent-to").textContent = email;
      emailStep.hidden = true;
      codeStep.hidden = false;
      document.querySelector("main").classList.add("alone");
      boxes.clear();
    });
  });

  codeStep.addEventListener("submit", (event) => {
    event.preventDefault();
    submitCode();
  });

  $("resend").addEventListener("click", (event) => during(event.currentTarget, askForCode));

  $("back").addEventListener("click", () => {
    showError(null);
    clearInterval(countdown);
    codeStep.hidden = true;
    emailStep.hidden = false;
    document.querySelector("main").classList.remove("alone");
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
  // Polar adds values of its own to the address; this page has no use for them, so they are taken out of the address bar and the history.
  history.replaceState(null, "", location.pathname);
  const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  let tries = 0;
  // The account appears when Polar's webhook has arrived, usually within seconds. Ask until then.
  const ask = () =>
    send("/api/handover", {}).then(
      (answer) => {
        if (answer.ready) {
          $("started-title").textContent = answer.trialEnds ? "Your free trial has started" : "Your subscription has started";
          $("started-text").textContent = answer.trialEnds ? `Free until ${day(answer.trialEnds)}, then $12 a month, before tax. Your account is ${answer.email}.` : `$12 a month, before tax. Your account is ${answer.email}.`;
          $("open-app").href = answer.link;
          $("waiting").hidden = true;
          $("started").hidden = false;
        } else if (answer.known && ++tries < 30) {
          setTimeout(ask, 2000);
        } else {
          $("waiting-text").textContent = answer.known
            ? "Polar has not confirmed the trial yet. It can take a few minutes. Then sign in from OpenWren: Settings, AI, OpenWren AI."
            : "To use it, open OpenWren, go to Settings, AI, choose OpenWren AI and sign in with your email address.";
        }
      },
      () => ($("waiting-text").textContent = "To use it, open OpenWren, go to Settings, AI, choose OpenWren AI and sign in with your email address."),
    );
  ask();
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
