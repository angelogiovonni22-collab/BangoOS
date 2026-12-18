# Private Storage recovery — issue 901

## Status and boundaries

Activation requires an operator. A merged workflow or green CI does not establish coverage. Database backups omit file bodies. The job reads the eight production buckets, copies plaintext only into private temporary directories on a fresh runner, stores encrypted objects and manifests off-site, then reconstructs the latest snapshot on a clean path. It never writes to production. Do not use a shared runner. This is a file backup, not a database, Auth, application secrets or configuration backup.

## Setup before enabling

1. Obtain owner approval for storage, network, Actions minutes and any retention lock. Create a dedicated private Backblaze B2 bucket in an approved region. Restrict the application key to this bucket with list, read and write only, without deletion. Keep independent administrative recovery access. Review the lifecycle with the owner. Use at least 125 days before hiding files, then retain hidden versions at least another day. Each monthly prefix shares objects for up to 31 days, so a 90-day object lifecycle would break late-month snapshots. Do not shorten this window. No purge or Object Lock is configured by this job. Without a separate retention lock an administrator could still delete the backup.
2. Create a dedicated Supabase S3 credential for the production project. Server S3 keys can bypass RLS. Use only in the protected recovery environment. Never use application login credentials. Verify the region and endpoint against the Storage settings. The script pins the source project. Confirm all expected buckets and reviewed minimum of 59 files. Added buckets or lower counts stop publication. If legitimate, review before changing the baseline.
3. Protect the GitHub environment named `bos-recovery` to allow only protected main deployments. Set environment variables SOURCE_REGION, B2_ENDPOINT (https://s3.REGION.backblazeb2.com), B2_BUCKET. Store environment secrets SOURCE_KEY_ID, SOURCE_SECRET, B2_KEY_ID, B2_APP_KEY, VAULT_PASSWORD and VAULT_SALT. Generate two independent long random secrets in a password manager and encode each using rclone obscure via stdin. Store the obscured outputs as the last two secrets and escrow both independently offline. Obscuring is reversible. Never paste keys in chat, commands, issues or repository files. Losing either secret can make all snapshots unreadable.
4. Set BOS_RECOVERY_ACTIONS_READ_TOKEN in the server deployment only to a repository-scoped Actions read token. It is optional for backup execution. Use the platform admin console to review status. Database dates remain in Supabase. Subscribe the incident owner to issue 901 and Actions failures. Configure an independent missed-run alarm before relying on automation. GitHub can delay scheduled jobs and cannot alert on its own outage.
5. After approval, set repository variable BOS_BACKUP_ENABLED to true and manually run Private Storage Recovery on main. Verify the job receipt against a fresh Storage inventory, all object sizes and counts. Remove or set the variable false to pause. The schedule targets minute 23 each hour UTC. A full source read and two vault reads occur each run. Budget for transfers, requests, runner minutes and file growth. Temporary disk must hold several copies. An independent recovery operator should perform a monthly restore using escrowed keys on a clean machine.

## Recovery drill

On a trusted Linux machine with Python 3.11+ and rclone, configure only the B2 and vault settings via a secret manager using a separate read-only key. Obtain the exact snapshot key from a successful run summary. Select a snapshot compatible with the database restore point. Record any intervening uploads or deletions. Run
`python3 scripts/recovery/vault.py restore "$SNAPSHOT_KEY" /private/new-restore-directory`
using a private parent directory and a nonexistent target. A failure leaves untrusted partial output, never use it for recovery. A successful run verifies each decrypted SHA-256 and size and reconstructs the bucket paths locally. Never use production as a test target.

Restore the database only to an approved isolated project with external effects disabled. Reconcile the manifest against the database by bucket, path, size and timestamp. Investigate every difference. Restore the matching verified contents through the Storage API to a separate empty private staging location. Do not delete metadata or overwrite occupied paths. Verify downloaded hashes again and test authorized and denied access. Document recovery time, missing changes and any migrations after the selected backup. Require separate owner approval for cutover or deletion.

## Local regression

Run `python3 scripts/recovery/test_vault.py` with local rclone. Fixtures contain synthetic bytes. Confirm version recovery, corruption rejection, encrypted filenames, no clobber and bucket-change protection. Use a disposable test bucket before enabling any real remote job.
