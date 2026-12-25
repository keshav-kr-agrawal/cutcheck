const read = (name: string) => process.env[name]?.trim() || undefined;

export const env = {
  get databaseUrl() {
    const url = read("DATABASE_URL");
    if (!url) throw new Error("DATABASE_URL is not set");
    return url;
  },
  get appUrl() {
    return read("APP_URL") ?? "http://localhost:3000";
  },
  workerUrl: () => read("WORKER_URL") ?? "http://localhost:8000",
  internalToken: () => read("INTERNAL_TOKEN"),
  storageDriver: () => (read("STORAGE_DRIVER") === "s3" ? "s3" : "local") as "s3" | "local",
  storageDir: () => read("STORAGE_DIR") ?? "./data",
  s3: () => ({ bucket: read("S3_BUCKET"), endpoint: read("S3_ENDPOINT"), region: read("S3_REGION") ?? "eu-north1" }),
  maxVideoBytes: () => Number(read("MAX_VIDEO_MB") ?? 500) * 1024 * 1024,
  smtpUrl: () => read("SMTP_URL"),
  mailFrom: () => read("MAIL_FROM") ?? "Cutcheck <no-reply@localhost>",
  demoMode: () => read("DEMO_MODE") === "1",
  demoDailyReviews: () => Number(read("DEMO_DAILY_REVIEWS") ?? 40),
};
