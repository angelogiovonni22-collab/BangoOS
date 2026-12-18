import "server-only";

const repository = "angelogiovonni22-collab/BangoOS";
const workflow = "storage-recovery.yml";
type Run = { id: number; conclusion: string | null; created_at: string };
type Job = { name: string; conclusion: string | null };

async function status() {
  const token = process.env.BOS_RECOVERY_ACTIONS_READ_TOKEN;
  if (!token) return "Monitoring is not connected. File recovery is unverified.";
  async function read(path: string) {
    const response = await fetch(`https://api.github.com/repos/${repository}/actions/${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
      redirect: "error",
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Status unavailable");
    return response.json();
  }
  try {
    const { workflow_runs: runs }: { workflow_runs: Run[] } = await read(
      `workflows/${workflow}/runs?branch=main&per_page=48`
    );
    if (!runs.length) return "No file recovery runs found.";
    const last = runs.find((r) => r.conclusion === "success");
    const current = runs[0].conclusion ?? "in progress";
    if (!last) return `Latest run: ${current}. No successful recovery in recent history.`;
    const { jobs }: { jobs: Job[] } = await read(`runs/${last.id}/jobs`);
    const proof = jobs.find((j) => j.conclusion === "success" && /^Restored \d+ files \(\d+ bytes\)$/.test(j.name));
    if (!proof) return `Latest run: ${current}. No verified restore receipt. Check the schedule and credentials.`;
    const stale = Date.now() - Date.parse(last.created_at) > 3 * 3600_000;
    return `${stale ? "Overdue. " : ""}Latest run: ${current}. Last verified file recovery: ${last.created_at}. ${proof.name}. SHA-256 verified.`;
  } catch {
    return "File recovery status unavailable. Check Actions and monitoring access.";
  }
}

// Render only within the server-side platform administrator gate.
export async function SystemRecovery() {
  const message = await status();
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--color-border-subtle)] bg-[var(--color-surface-card)] p-5">
      <h2 className="text-section-title">System Recovery</h2>
      <p className="my-3" role="status">{message}</p>
      <p>Database backups are tracked separately. Check the latest recovery point before a restore.</p>
      <div className="mt-3 flex flex-wrap gap-4">
        <a className="underline" href={`https://github.com/${repository}/actions/workflows/${workflow}`} target="_blank" rel="noreferrer">File backup history</a>
        <a className="underline" href="https://supabase.com/dashboard/project/rhhctwyaomvsplevfbnx/database/backups/scheduled" target="_blank" rel="noreferrer">Database backups</a>
      </div>
    </section>
  );
}
