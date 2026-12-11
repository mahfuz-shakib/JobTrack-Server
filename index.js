/*
 * JobTrack API
 * Express + MongoDB Native Driver
 * Single-user deployment: API authorization is intentionally not enforced yet.
 */
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 5000;
// const allowedOrigins = [
//   "http://localhost:5173",
//   "http://localhost:5000",
//   "https://jobtrack-server-i6wi.onrender.com",
//   "https://jobtracker301.vercel.app",
//   process.env.FRONTEND_URL,
// ].filter(Boolean);

// app.use(cors({ origin: allowedOrigins }));
// const cors = require("cors");

const allowedOrigins = [
  "http://localhost:5173",
  "https://jobtracker301.vercel.app",
];

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests without an Origin header
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Not allowed by CORS"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json({ limit: "1mb" }));

const client = new MongoClient(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017", {
  serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
});
let jobsCollection;

const APPLICATION_STATUSES = [
  "Not Applied", "Applied", "Admit Card Available", "Exam Completed", "Result Published",
];
const PRIORITIES = ["High", "Medium", "Low"];
const CATEGORIES = [
  "BCS", "Non-Cadre", "Government Bank", "Ministry", "Directorate",
  "Autonomous Institution", "Technical / IT", "Other",
];
const STAGE_FIELDS = [
  ["preliminaryDate", "preliminary", "Preliminary Examination"],
  ["writtenDate", "written", "Written Examination"],
  ["vivaDate", "viva", "Viva Examination"],
];

function stageDateFor(job, stage) {
  const exam = job.examination || {};
  const field = `${stage}Date`;
  if (exam[field]) return exam[field];
  const legacyType = String(exam.examType || "").toLowerCase();
  const matches = stage === "preliminary" ? legacyType.includes("prelim")
    : stage === "written" ? legacyType.includes("written")
      : stage === "viva" ? legacyType.includes("viva") : false;
  return matches ? exam.examDate || null : null;
}

const isValidObjectId = (id) => ObjectId.isValid(id) && String(new ObjectId(id)) === id;
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cleanText = (value, max = 20000) => typeof value === "string" ? value.trim().slice(0, max) : "";
const safeArray = (value) => Array.isArray(value) ? value : [];

function dateValue(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const raw = String(value);
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const parsed = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isUpcoming(value, now = new Date()) {
  const date = dateValue(value);
  if (!date) return false;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return target >= today;
}

function createJobDocument(data = {}) {
  const now = new Date();
  const basic = data.basicInfo || {};
  const application = data.application || {};
  const examination = data.examination || {};
  const additional = data.additionalInfo || {};

  const customFields = safeArray(additional.customFields)
    .slice(0, 100)
    .map((field, index) => ({
      id: cleanText(field?.id, 100) || `custom-${index + 1}`,
      label: cleanText(field?.label, 200),
      value: cleanText(field?.value, 10000),
    }))
    .filter((field) => field.label || field.value);

  const importantLinks = safeArray(additional.importantLinks)
    .slice(0, 50)
    .map((link) => ({
      label: cleanText(link?.label, 200),
      url: cleanText(link?.url, 2000),
    }))
    .filter((link) => link.label || link.url);

  return {
    basicInfo: {
      title: cleanText(basic.title, 300),
      organization: cleanText(basic.organization, 300),
      category: CATEGORIES.includes(basic.category) ? basic.category : "Other",
      jobType: cleanText(basic.jobType, 100) || "Government",
      circularNumber: cleanText(basic.circularNumber, 200),
      publishedDate: basic.publishedDate || null,
      priority: PRIORITIES.includes(basic.priority) ? basic.priority : "Medium",
      isFavorite: Boolean(basic.isFavorite),
    },
    application: {
      startDate: application.startDate || null,
      deadline: application.deadline || null,
      url: cleanText(application.url, 2000),
      status: APPLICATION_STATUSES.includes(application.status) ? application.status : "Not Applied",
      appliedAt: application.appliedAt || null,
      paymentStatus: cleanText(application.paymentStatus, 100) || "Not Required",
      trackingId: cleanText(application.trackingId, 300),
    },
    examination: {
      admitCardDate: examination.admitCardDate || null,
      admitCardUrl: cleanText(examination.admitCardUrl, 2000),
      // Legacy combined exam fields are retained for existing records and old clients.
      examDate: examination.examDate || null,
      examType: cleanText(examination.examType, 100),
      examCenter: cleanText(examination.examCenter, 300),
      notes: cleanText(examination.notes, 20000),
      preliminaryDate: examination.preliminaryDate || null,
      writtenDate: examination.writtenDate || null,
      vivaDate: examination.vivaDate || null,
    },
    additionalInfo: {
      description: cleanText(additional.description),
      eligibility: cleanText(additional.eligibility),
      circularUrl: cleanText(additional.circularUrl, 2000),
      personalNotes: cleanText(additional.personalNotes),
      importantLinks,
      customFields,
    },
    createdAt: now,
    updatedAt: now,
  };
}

function validateJob(data = {}) {
  const errors = [];
  if (!cleanText(data.basicInfo?.title, 300)) errors.push("Job title is required");
  if (!cleanText(data.basicInfo?.organization, 300)) errors.push("Organization is required");
  if (data.basicInfo?.priority && !PRIORITIES.includes(data.basicInfo.priority)) errors.push("Invalid priority");
  if (data.application?.status && !APPLICATION_STATUSES.includes(data.application.status)) errors.push("Invalid application status");
  if (data.basicInfo?.category && !CATEGORIES.includes(data.basicInfo.category)) errors.push("Invalid job category");
  return errors;
}

function normalizeJob(job) {
  return {
    ...job,
    basicInfo: job.basicInfo || {},
    application: job.application || {},
    examination: job.examination || {},
    additionalInfo: job.additionalInfo || {},
  };
}

function buildDashboardOverview(jobs) {
  const now = new Date();
  const normalized = jobs.map(normalizeJob);
  const sortByDate = (getDate) => normalized
    .filter((job) => isUpcoming(getDate(job), now))
    .sort((a, b) => dateValue(getDate(a)) - dateValue(getDate(b)))
    .slice(0, 3);

  const withStageDate = (items, stage) => items.map((job) => ({
    ...job,
    examination: { ...job.examination, [`${stage}Date`]: stageDateFor(job, stage) },
  }));
  const preliminary = withStageDate(sortByDate((job) => stageDateFor(job, "preliminary")), "preliminary");
  const written = withStageDate(sortByDate((job) => stageDateFor(job, "written")), "written");
  const viva = withStageDate(sortByDate((job) => stageDateFor(job, "viva")), "viva");
  // Flatten all independently tracked exam stages and return the nearest two events.
  // A single job may appear more than once when multiple stages have upcoming dates.
  const nextExams = normalized.flatMap((job) => STAGE_FIELDS.map(([field, stage]) => {
    const date = stageDateFor(job, stage);
    return isUpcoming(date, now) ? { ...job, nextExam: { stage, date } } : null;
  }).filter(Boolean))
    .sort((a, b) => dateValue(a.nextExam.date) - dateValue(b.nextExam.date))
    .slice(0, 2);
  // Include legacy combined exam records when their stage can be identified.
  for (const job of normalized) {
    if (!job.examination.examDate) continue;
    const legacyType = String(job.examination.examType || "").toLowerCase();
    const stage = legacyType.includes("prelim") ? "preliminary"
      : legacyType.includes("written") ? "written"
        : legacyType.includes("viva") ? "viva" : null;
    if (!stage || stageDateFor(job, stage)) continue;
    if (isUpcoming(job.examination.examDate, now)) {
      nextExams.push({ ...job, nextExam: { stage, date: job.examination.examDate } });
    }
  }
  nextExams.sort((a, b) => dateValue(a.nextExam.date) - dateValue(b.nextExam.date));
  nextExams.splice(2);
  const deadlines = sortByDate((job) => job.application.deadline);
  const recentApplied = normalized
    .filter((job) => job.application.status && job.application.status !== "Not Applied")
    .sort((a, b) => dateValue(b.application.appliedAt || b.updatedAt || b.createdAt) - dateValue(a.application.appliedAt || a.updatedAt || a.createdAt))
    .slice(0, 3);
  const recentSaved = [...normalized]
    .sort((a, b) => dateValue(b.createdAt) - dateValue(a.createdAt))
    .slice(0, 3);

  return { nextExams, preliminary, written, viva, recentApplied, recentSaved, deadlines };
}

app.get("/", (_req, res) => { void _req; return res.send("JobTrack API is running!"); });
app.get("/api/health", (_req, res) => {
  void _req;
  return res.send({
  success: true,
  message: "Server is running",
  database: jobsCollection ? "connected" : "disconnected",
  });
});

app.post("/api/jobs", async (req, res, next) => {
  try {
    const errors = validateJob(req.body);
    if (errors.length) return res.status(400).send({ success: false, message: "Validation failed", errors });
    const job = createJobDocument(req.body);
    const result = await jobsCollection.insertOne(job);
    return res.status(201).send({ success: true, message: "Job created successfully", insertedId: result.insertedId, job: { _id: result.insertedId, ...job } });
  } catch (error) { return next(error); }
});

app.get("/api/jobs", async (req, res, next) => {
  try {
    const { search, category, status, priority, favorite, upcomingOnly, sort = "newest" } = req.query;
    const currentPage = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const perPage = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 10)));
    const query = {};
    if (typeof search === "string" && search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), "i");
      query.$or = [
        { "basicInfo.title": regex },
        { "basicInfo.organization": regex },
        { "basicInfo.circularNumber": regex },
      ];
    }
    if (category && category !== "All" && category !== "All Categories") query["basicInfo.category"] = category;
    if (status && status !== "All" && status !== "All Statuses") query["application.status"] = status;
    if (priority && priority !== "All" && priority !== "All Priorities") query["basicInfo.priority"] = priority;
    if (favorite === "true") query["basicInfo.isFavorite"] = true;

    let jobs = await jobsCollection.find(query).toArray();
    if (upcomingOnly === "true") jobs = jobs.filter((job) => isUpcoming(normalizeJob(job).application.deadline));

    const priorityRank = { High: 0, Medium: 1, Low: 2 };
    const sorters = {
      newest: (a, b) => dateValue(b.createdAt) - dateValue(a.createdAt),
      oldest: (a, b) => dateValue(a.createdAt) - dateValue(b.createdAt),
      deadline: (a, b) => (dateValue(a.application?.deadline)?.getTime() ?? Infinity) - (dateValue(b.application?.deadline)?.getTime() ?? Infinity),
      exam: (a, b) => {
        const nextDate = (job) => [job.examination?.preliminaryDate, job.examination?.writtenDate, job.examination?.vivaDate, job.examination?.examDate]
          .map(dateValue).filter(Boolean).sort((x, y) => x - y)[0]?.getTime() ?? Infinity;
        return nextDate(a) - nextDate(b);
      },
      priority: (a, b) => (priorityRank[a.basicInfo?.priority] ?? 1) - (priorityRank[b.basicInfo?.priority] ?? 1),
    };
    jobs.sort(sorters[sort] || sorters.newest);
    const filteredTotal = jobs.length;
    const pagedJobs = jobs.slice((currentPage - 1) * perPage, currentPage * perPage).map(normalizeJob);
    return res.send({ success: true, totalJobs: filteredTotal, currentPage, totalPages: Math.ceil(filteredTotal / perPage), jobs: pagedJobs });
  } catch (error) { return next(error); }
});

app.get("/api/jobs/:id", async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).send({ success: false, message: "Invalid job ID" });
    const job = await jobsCollection.findOne({ _id: new ObjectId(req.params.id) });
    if (!job) return res.status(404).send({ success: false, message: "Job not found" });
    return res.send({ success: true, job: normalizeJob(job) });
  } catch (error) { return next(error); }
});

app.patch("/api/jobs/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) return res.status(400).send({ success: false, message: "Invalid job ID" });
    const objectId = new ObjectId(id);
    const existing = await jobsCollection.findOne({ _id: objectId });
    if (!existing) return res.status(404).send({ success: false, message: "Job not found" });
    const current = normalizeJob(existing);
    const merged = {
      ...current,
      ...req.body,
      basicInfo: { ...current.basicInfo, ...(req.body.basicInfo || {}) },
      application: { ...current.application, ...(req.body.application || {}) },
      examination: { ...current.examination, ...(req.body.examination || {}) },
      additionalInfo: { ...current.additionalInfo, ...(req.body.additionalInfo || {}) },
    };
    const errors = validateJob(merged);
    if (errors.length) return res.status(400).send({ success: false, message: "Validation failed", errors });

    const allowedSections = ["basicInfo", "application", "examination", "additionalInfo"];
    const updateData = {};
    for (const section of allowedSections) {
      if (req.body[section] !== undefined) updateData[section] = merged[section];
    }
    updateData.updatedAt = new Date();
    await jobsCollection.updateOne({ _id: objectId }, { $set: updateData });
    const updatedJob = await jobsCollection.findOne({ _id: objectId });
    return res.send({ success: true, message: "Job updated successfully", job: normalizeJob(updatedJob) });
  } catch (error) { return next(error); }
});

app.delete("/api/jobs/:id", async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).send({ success: false, message: "Invalid job ID" });
    const result = await jobsCollection.deleteOne({ _id: new ObjectId(req.params.id) });
    if (!result.deletedCount) return res.status(404).send({ success: false, message: "Job not found" });
    return res.send({ success: true, message: "Job deleted successfully" });
  } catch (error) { return next(error); }
});

app.patch("/api/jobs/:id/favorite", async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).send({ success: false, message: "Invalid job ID" });
    const objectId = new ObjectId(req.params.id);
    const job = await jobsCollection.findOne({ _id: objectId });
    if (!job) return res.status(404).send({ success: false, message: "Job not found" });
    const isFavorite = !Boolean(job.basicInfo?.isFavorite);
    await jobsCollection.updateOne({ _id: objectId }, { $set: { "basicInfo.isFavorite": isFavorite, updatedAt: new Date() } });
    return res.send({ success: true, isFavorite, message: "Favorite status updated" });
  } catch (error) { return next(error); }
});

app.get("/api/dashboard/stats", async (_req, res, next) => {
  void _req;
  try {
    const jobs = (await jobsCollection.find({}).toArray()).map(normalizeJob);
    const now = new Date();
    const upcomingDeadlines = jobs.filter((job) => isUpcoming(job.application.deadline, now));
    const upcomingPreliminary = jobs.filter((job) => isUpcoming(stageDateFor(job, "preliminary"), now));
    const upcomingWritten = jobs.filter((job) => isUpcoming(stageDateFor(job, "written"), now));
    const upcomingViva = jobs.filter((job) => isUpcoming(stageDateFor(job, "viva"), now));
    const expiredJobs = jobs.filter((job) => {
      const date = dateValue(job.application.deadline);
      return date && date < new Date(now.getFullYear(), now.getMonth(), now.getDate());
    });
    const stats = {
      totalJobs: jobs.length,
      appliedJobs: jobs.filter((job) => job.application.status && job.application.status !== "Not Applied").length,
      notAppliedJobs: jobs.filter((job) => !job.application.status || job.application.status === "Not Applied").length,
      upcomingDeadlines: upcomingDeadlines.length,
      upcomingExams: upcomingPreliminary.length + upcomingWritten.length + upcomingViva.length,
      upcomingPreliminary: upcomingPreliminary.length,
      upcomingWritten: upcomingWritten.length,
      upcomingViva: upcomingViva.length,
      expiredJobs: expiredJobs.length,
      favorites: jobs.filter((job) => job.basicInfo.isFavorite).length,
    };
    return res.send({ success: true, stats });
  } catch (error) { return next(error); }
});

app.get("/api/dashboard/overview", async (_req, res, next) => {
  void _req;
  try {
    const jobs = await jobsCollection.find({}).toArray();
    return res.send({ success: true, sections: buildDashboardOverview(jobs) });
  } catch (error) { return next(error); }
});

app.get("/api/calendar/events", async (_req, res, next) => {
  void _req;
  try {
    const jobs = (await jobsCollection.find({}).toArray()).map(normalizeJob);
    const events = [];
    for (const job of jobs) {
      const base = { jobId: job._id, organization: job.basicInfo.organization };
      const add = (type, label, date) => {
        if (date) events.push({ id: `${job._id}-${type}`, ...base, title: `${job.basicInfo.title || "Job"} - ${label}`, date, type });
      };
      add("deadline", "Application Deadline", job.application.deadline);
      add("admit", "Admit Card", job.examination.admitCardDate);
      for (const [field, type, label] of STAGE_FIELDS) add(type, label, job.examination[field]);

      // Backward compatibility: old records may only have examDate/examType.
      if (job.examination.examDate) {
        const legacyDate = dateValue(job.examination.examDate);
        const matchesStage = STAGE_FIELDS.some(([field]) => {
          const stageDate = dateValue(job.examination[field]);
          return stageDate && legacyDate && stageDate.getFullYear() === legacyDate.getFullYear()
            && stageDate.getMonth() === legacyDate.getMonth() && stageDate.getDate() === legacyDate.getDate();
        });
        if (!matchesStage) {
          const legacyType = String(job.examination.examType || "").toLowerCase();
          const type = legacyType.includes("prelim") ? "preliminary"
            : legacyType.includes("written") ? "written"
              : legacyType.includes("viva") ? "viva" : "exam";
          const label = type === "exam" ? "Examination" : `${type[0].toUpperCase()}${type.slice(1)} Examination`;
          add(type, label, job.examination.examDate);
        }
      }
    }
    events.sort((a, b) => (dateValue(a.date)?.getTime() ?? 0) - (dateValue(b.date)?.getTime() ?? 0));
    return res.send({ success: true, events });
  } catch (error) { return next(error); }
});

app.use((err, _req, res, _next) => {
  void _req;
  void _next;
  // Avoid returning internal database/configuration details to clients.
  console.error("API Error:", err?.message || err);
  return res.status(500).send({ success: false, message: "Internal server error" });
});

async function startServer() {
  try {
    if (!process.env.MONGODB_URI || !process.env.MONGODB_DB) {
      throw new Error("MONGODB_URI and MONGODB_DB must be configured in backend .env");
    }
    await client.connect();
    const db = client.db(process.env.MONGODB_DB);
    jobsCollection = db.collection("jobs");
    await db.command({ ping: 1 });
    console.log("MongoDB connected successfully");
    app.listen(PORT, () => console.log(`JobTrack API running on port ${PORT}`));
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
