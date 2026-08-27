import { createServer } from "node:http";
import { access, readFile, rename, writeFile, mkdir } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { fileURLToPath, URL } from "node:url";
import { GoogleGenAI } from "@google/genai";

const PORT = Number(process.env.PORT || 3000);
const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(ROOT, "public");
const DATA_DIR = join(ROOT, "data");
const DB_PATH = join(DATA_DIR, "db.json");
const ENV_PATH = join(ROOT, ".env");
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;

await loadEnvFile();


const aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const sessions = new Map();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

const emailPrompts = [
  {
    id: "email-library-hours",
    title: "Requesting Longer Library Hours",
    scenario:
      "You are a university student. The campus library will close two hours earlier during final exam week because of staff shortages. Many students depend on the library in the evening because their dorm rooms are noisy. Write an email to the library director.",
    recipient: "Dr. Karen Holt, Library Director",
    requiredPoints: [
      "Explain why the evening hours are important to students.",
      "Suggest one practical way to keep the library open later.",
      "Ask politely for a response before exam week begins."
    ],
    topic: "campus services"
  },
  {
    id: "email-project-extension",
    title: "Asking for a Project Extension",
    scenario:
      "You are taking an environmental science class. Your group presentation is due on Friday, but two members have been sick and your group needs more time to finish the slides. Write an email to your professor.",
    recipient: "Professor Adams",
    requiredPoints: [
      "Describe the problem your group is facing.",
      "Request a specific new deadline.",
      "Explain how your group will use the extra time responsibly."
    ],
    topic: "academic request"
  },
  {
    id: "email-club-event",
    title: "Inviting a Guest Speaker",
    scenario:
      "You are organizing a student club event about career planning. A local business owner has agreed to speak, but you need to confirm details. Write an email to the guest speaker.",
    recipient: "Ms. Priya Shah",
    requiredPoints: [
      "Thank her for agreeing to speak.",
      "Confirm the date, time, and room for the event.",
      "Ask what equipment she needs for her presentation."
    ],
    topic: "event planning"
  },
  {
    id: "email-roommate-issue",
    title: "Solving a Dormitory Problem",
    scenario:
      "You live in a student dormitory. Your roommate often invites friends over late at night, which makes it hard for you to sleep and study. Write an email to the resident assistant.",
    recipient: "Resident Assistant Lee",
    requiredPoints: [
      "Explain the situation clearly and politely.",
      "Describe how it affects your study or rest.",
      "Suggest a meeting to find a fair solution."
    ],
    topic: "student life"
  },
  {
    id: "email-volunteer-schedule",
    title: "Changing a Volunteer Schedule",
    scenario:
      "You volunteer at a campus food pantry every Tuesday afternoon. Your class schedule has changed, so you cannot come at your usual time. Write an email to the volunteer coordinator.",
    recipient: "Mr. Daniel Brooks",
    requiredPoints: [
      "Explain why you need to change your schedule.",
      "Offer two alternative times when you are available.",
      "Confirm that you still want to continue volunteering."
    ],
    topic: "community service"
  }
];

const discussionPrompts = [
  {
    id: "discussion-ai-tools",
    course: "Introduction to Education",
    professor:
      "Some universities allow students to use AI tools for brainstorming, while others restrict them. What policy do you think is best for university classes?",
    students: [
      {
        name: "Mina",
        response:
          "I think AI tools should be allowed if students explain how they used them. This teaches honesty and helps students learn how to use technology responsibly."
      },
      {
        name: "Carlos",
        response:
          "I disagree. If students depend too much on AI, professors cannot know whether the work shows the student's real ability."
      }
    ],
    topic: "technology in education"
  },
  {
    id: "discussion-online-classes",
    course: "University Life Seminar",
    professor:
      "Many universities now offer both online and in-person classes. Should first-year students be required to take most classes in person?",
    students: [
      {
        name: "Nadia",
        response:
          "Yes. New students need face-to-face contact because it helps them make friends and ask questions more easily."
      },
      {
        name: "Owen",
        response:
          "Online classes can be better for students who work part time or commute. Flexibility is also important in the first year."
      }
    ],
    topic: "course format"
  },
  {
    id: "discussion-public-transport",
    course: "Urban Studies",
    professor:
      "A city has limited money to improve transportation. Should it spend more on bike lanes or on faster buses?",
    students: [
      {
        name: "Jin",
        response:
          "Bike lanes are cheaper and encourage healthy habits. They also reduce traffic in busy parts of the city."
      },
      {
        name: "Elena",
        response:
          "Buses help more people, including older adults and students who live far from campus. Faster buses would have a bigger impact."
      }
    ],
    topic: "city planning"
  },
  {
    id: "discussion-group-work",
    course: "Business Communication",
    professor:
      "Some instructors grade group projects with one shared grade, while others give each student an individual grade. Which method is fairer?",
    students: [
      {
        name: "Aisha",
        response:
          "A shared grade encourages teamwork because everyone has to support the final result."
      },
      {
        name: "Ben",
        response:
          "Individual grades are fairer because sometimes one student does much more work than the others."
      }
    ],
    topic: "academic assessment"
  },
  {
    id: "discussion-campus-jobs",
    course: "Student Success",
    professor:
      "Do you think universities should encourage students to work part-time jobs while studying, or should students focus only on academics?",
    students: [
      {
        name: "Sara",
        response:
          "Part-time jobs help students learn responsibility and manage money, so universities should support them."
      },
      {
        name: "Leo",
        response:
          "Students already have heavy academic pressure. Working too many hours can hurt their grades and health."
      }
    ],
    topic: "student work"
  }
];

async function ensureDb() {
  await mkdir(DATA_DIR, { recursive: true });
  try {
    const db = JSON.parse(await readFile(DB_PATH, "utf8"));
    if (!Array.isArray(db.users)) db.users = [];
    if (!Array.isArray(db.attempts)) db.attempts = [];
    return db;
  } catch (error) {
    if (error.code !== "ENOENT") {
      const backupPath = join(DATA_DIR, `db.invalid-${Date.now()}.json`);
      try {
        await rename(DB_PATH, backupPath);
      } catch {
        // Continue by creating a fresh database if the invalid file cannot be moved.
      }
    }
    const db = { users: [], attempts: [] };
    await saveDb(db);
    return db;
  }
}

async function saveDb(db) {
  await mkdir(DATA_DIR, { recursive: true });
  const tempPath = join(DATA_DIR, `db.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tempPath, `${JSON.stringify(db, null, 2)}\n`, "utf8");
  await rename(tempPath, DB_PATH);
}

async function loadEnvFile() {
  try {
    const content = await readFile(ENV_PATH, "utf8");
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return;
      const separatorIndex = trimmed.indexOf("=");
      if (separatorIndex === -1) return;
      const key = trimmed.slice(0, separatorIndex).trim();
      const rawValue = trimmed.slice(separatorIndex + 1).trim();
      const value = rawValue.replace(/^["']|["']$/g, "");
      if (key && process.env[key] === undefined) process.env[key] = value;
    });
  } catch {
    // A missing .env file is fine; the app will show a clear API-key error on submission.
  }
}

function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const candidate = scryptSync(password, salt, 64);
  return timingSafeEqual(Buffer.from(hash, "hex"), candidate);
}

function parseCookies(cookieHeader = "") {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((cookie) => cookie.trim().split("="))
      .filter(([key, value]) => key && value)
  );
}

function createSession(userId) {
  const token = randomBytes(32).toString("hex");
  sessions.set(token, { userId, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSessionUserId(request) {
  const token = parseCookies(request.headers.cookie).session;
  const session = token && sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return null;
  }
  return session.userId;
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    ...headers
  });
  response.end(JSON.stringify(payload));
}

function requireUser(request, response) {
  const userId = getSessionUserId(request);
  if (!userId) {
    sendJson(response, 401, { error: "Please sign in first." });
    return null;
  }
  return userId;
}

function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function countWords(text = "") {
  const words = text.trim().match(/\b[\w'-]+\b/g);
  return words ? words.length : 0;
}

function firstPhrase(text = "", minWords = 3) {
  const sentence = text
    .split(/[.!?]/)
    .map((item) => item.trim())
    .find((item) => item.split(/\s+/).length >= minWords);
  return sentence || text.trim().split(/\s+/).slice(0, 8).join(" ");
}

function heuristicFeedback(attempt) {
  const emailWords = countWords(attempt.emailResponse);
  const discussionWords = countWords(attempt.discussionResponse);
  const emailCoverage = attempt.emailPrompt.requiredPoints.filter((point) => {
    const importantWords = point.toLowerCase().match(/[a-z]{5,}/g) || [];
    return importantWords.some((word) => attempt.emailResponse.toLowerCase().includes(word.slice(0, 6)));
  }).length;
  const discussionHasOpinion = /\b(i think|i believe|in my opinion|i agree|i disagree|my view)\b/i.test(
    attempt.discussionResponse
  );
  const score = Math.max(
    1,
    Math.min(
      6,
      2.5 +
        Math.min(emailWords, 130) / 130 +
        Math.min(discussionWords, 150) / 120 +
        emailCoverage * 0.25 +
        (discussionHasOpinion ? 0.5 : 0)
    )
  );

  return {
    source: "local-demo",
    overallScore: Number((Math.round(score * 2) / 2).toFixed(1)),
    email: {
      score: Number((Math.round((score - 0.2) * 2) / 2).toFixed(1)),
      summary: "You answer the basic situation, but the response needs more natural development and clearer TOEFL-style organization.",
      strengths: ["You responded to the situation and used email-like language."],
      improvements: [
        emailWords < 90 ? "Develop the email with more detail, aiming for about 100-140 words." : "Make each required point explicit.",
        "Use a clear greeting, polite request, and closing."
      ],
      usefulLanguage: [
        "I am writing to ask whether...",
        "I would appreciate it if...",
        "One possible solution would be..."
      ],
      annotations: [
        {
          exactQuote: firstPhrase(attempt.emailResponse),
          category: "clarity",
          suggestion: "I am writing to ask whether it would be possible to...",
          explanation: "A direct opening makes the purpose of the email clearer and more polite."
        },
        {
          exactQuote: attempt.emailResponse.trim().split(/\s+/).slice(-8).join(" "),
          category: "tone",
          suggestion: "Thank you for your time and consideration.",
          explanation: "A formal closing helps the email sound respectful and complete."
        }
      ]
    },
    discussion: {
      score: Number((Math.round(score * 2) / 2).toFixed(1)),
      summary: "Your response addresses the topic, but it should connect more clearly to the class discussion and use a more academic explanation.",
      strengths: ["Your response addresses the discussion topic."],
      improvements: [
        discussionWords < 100 ? "Write at least 100 words for the academic discussion task." : "Add a more specific example.",
        "Refer briefly to one classmate's idea before adding your own point."
      ],
      usefulLanguage: [
        "I see why [student] argues that...",
        "However, I would add that...",
        "For example, in a university setting..."
      ],
      annotations: [
        {
          exactQuote: firstPhrase(attempt.discussionResponse),
          category: "argument",
          suggestion: "I agree with [student]'s point that..., but I would also add that...",
          explanation: "The academic discussion task is stronger when you respond to the conversation before giving your own view."
        },
        {
          exactQuote: attempt.discussionResponse.trim().split(/\s+/).slice(-10).join(" "),
          category: "support",
          suggestion: "For example, this would help students because...",
          explanation: "A concrete example makes the opinion more convincing and easier to score highly."
        }
      ]
    },
    priorityMistakes: [
      "Check that every email bullet is answered.",
      "Support opinions with concrete examples.",
      "Keep tone polite for email and academic for discussion."
    ],
    note: "Set OPENAI_API_KEY to receive real OpenAI model feedback."
  };
}



async function aiFeedback(attempt) {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not set. Add it to .env, restart the server, and submit again.");
  }

  const systemInstruction = `You are an experienced TOEFL writing teacher. Give warm, specific, human feedback. Focus on task achievement, organization, development, tone, grammar, vocabulary, and natural phrasing. Do not sound generic.`;

  const promptText = `
Evaluate these TOEFL writing practice tasks:

Task 1 (Email):
Prompt: ${JSON.stringify(attempt.emailPrompt)}
Student Response: ${attempt.emailResponse}

Task 2 (Academic Discussion):
Prompt: ${JSON.stringify(attempt.discussionPrompt)}
Student Response: ${attempt.discussionResponse}

Return ONLY valid JSON with this structure:
{
  "source": "gemini",
  "overallScore": number (1-6 scale in 0.5 increments),
  "email": {
    "score": number,
    "summary": "string",
    "strengths": ["string"],
    "improvements": ["string"],
    "usefulLanguage": ["string"],
    "annotations": [
      {
        "exactQuote": "exact quote from student text",
        "category": "string",
        "suggestion": "string",
        "explanation": "string"
      }
    ]
  },
  "discussion": {
    "score": number,
    "summary": "string",
    "strengths": ["string"],
    "improvements": ["string"],
    "usefulLanguage": ["string"],
    "annotations": [
      {
        "exactQuote": "exact quote from student text",
        "category": "string",
        "suggestion": "string",
        "explanation": "string"
      }
    ]
  },
  "priorityMistakes": ["string"]
}
`;

  try {
    const response = await aiClient.models.generateContent({
      model: "gemini-3.6-flash",
      contents: promptText,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
      },
    });

    const feedback = JSON.parse(response.text);
    return { ...feedback, source: "gemini" };
  } catch (error) {
    throw new Error(`Gemini evaluation failed: ${error.message}`);
  }
}

async function handleApi(request, response, pathname) {
  const db = await ensureDb();

  if (pathname === "/api/signup" && request.method === "POST") {
    const { name, email, password } = await readJson(request);
    if (!name || !email || !password || password.length < 6) {
      return sendJson(response, 400, { error: "Name, email, and a 6+ character password are required." });
    }
    const normalizedEmail = email.toLowerCase().trim();
    if (db.users.some((user) => user.email === normalizedEmail)) {
      return sendJson(response, 409, { error: "An account with this email already exists." });
    }
    const user = {
      id: randomBytes(12).toString("hex"),
      name: name.trim(),
      email: normalizedEmail,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
    await saveDb(db);
    const token = createSession(user.id);
    return sendJson(
      response,
      201,
      { user: { id: user.id, name: user.name, email: user.email } },
      { "set-cookie": `session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}` }
    );
  }

  if (pathname === "/api/signin" && request.method === "POST") {
    const { email, password } = await readJson(request);
    const user = db.users.find((item) => item.email === String(email || "").toLowerCase().trim());
    if (!user || !verifyPassword(password || "", user.passwordHash)) {
      return sendJson(response, 401, { error: "Incorrect email or password." });
    }
    const token = createSession(user.id);
    return sendJson(
      response,
      200,
      { user: { id: user.id, name: user.name, email: user.email } },
      { "set-cookie": `session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}` }
    );
  }

  if (pathname === "/api/signout" && request.method === "POST") {
    const token = parseCookies(request.headers.cookie).session;
    if (token) sessions.delete(token);
    return sendJson(response, 200, { ok: true }, { "set-cookie": "session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0" });
  }

  if (pathname === "/api/me" && request.method === "GET") {
    const userId = getSessionUserId(request);
    const user = db.users.find((item) => item.id === userId);
    return sendJson(response, 200, {
      user: user ? { id: user.id, name: user.name, email: user.email } : null
    });
  }

  const userId = requireUser(request, response);
  if (!userId) return;

  if (pathname === "/api/practice/start" && request.method === "POST") {
    return sendJson(response, 200, {
      attemptId: randomBytes(12).toString("hex"),
      timers: { emailSeconds: 600, discussionSeconds: 600 },
      emailPrompt: randomItem(emailPrompts),
      discussionPrompt: randomItem(discussionPrompts)
    });
  }

  if (pathname === "/api/attempts" && request.method === "GET") {
    const attempts = db.attempts
      .filter((attempt) => attempt.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ userId: _userId, ...attempt }) => attempt);
    return sendJson(response, 200, { attempts });
  }

  const attemptMatch = pathname.match(/^\/api\/attempts\/([^/]+)$/);
  if (attemptMatch && request.method === "GET") {
    const attempt = db.attempts.find((item) => item.userId === userId && item.id === attemptMatch[1]);
    if (!attempt) return sendJson(response, 404, { error: "Attempt not found." });
    const { userId: _userId, ...safeAttempt } = attempt;
    return sendJson(response, 200, { attempt: safeAttempt });
  }

  if (pathname === "/api/attempts" && request.method === "POST") {
    const body = await readJson(request);
    if (!body.emailPrompt || !body.discussionPrompt || !body.emailResponse || !body.discussionResponse) {
      return sendJson(response, 400, { error: "Both task responses are required." });
    }
    const attempt = {
      id: body.attemptId || randomBytes(12).toString("hex"),
      userId,
      createdAt: new Date().toISOString(),
      emailPrompt: body.emailPrompt,
      discussionPrompt: body.discussionPrompt,
      emailResponse: body.emailResponse,
      discussionResponse: body.discussionResponse,
      timing: body.timing || {}
    };
    try {
      attempt.feedback = await aiFeedback(attempt);
    } catch (error) {
      return sendJson(response, 502, { error: error.message });
    }
    db.attempts.push(attempt);
    await saveDb(db);
    return sendJson(response, 201, { attempt: { ...attempt, userId: undefined } });
  }

  sendJson(response, 404, { error: "API route not found." });
}

async function serveStatic(request, response, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const filePath = normalize(join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  try {
    await access(filePath);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }
  const stream = createReadStream(filePath);
  stream.on("error", () => {
    response.destroy();
  });
  response.writeHead(200, { "content-type": mimeTypes[extname(filePath)] || "application/octet-stream" });
  stream.pipe(response);
}

createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url, `http://${request.headers.host}`);
    if (pathname.startsWith("/api/")) {
      await handleApi(request, response, pathname);
    } else {
      await serveStatic(request, response, pathname);
    }
  } catch (error) {
    sendJson(response, 500, { error: error.message });
  }
}).listen(PORT, () => {
  console.log(`TOEFL writing app running at http://localhost:${PORT}`);
});
