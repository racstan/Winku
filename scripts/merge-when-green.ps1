# Merges a GitHub PR only when the local Gitea CI run for the PR's own head commit has finished
# green. Never merges on red, on a missing run, or on a run for an older commit.
#
#   pwsh -File scripts/merge-when-green.ps1 [-Pr 123] [-WaitMinutes 45] [-CheckOnly]
#
# Without -Pr it uses the PR of the current branch. Push the branch to both remotes first
# (git push origin HEAD; git push gitea HEAD): Gitea runs CI on every pushed branch. The token
# is read from the user's GITEA_TOKEN variable and never printed. CONTRIBUTING.md has the flow.
param(
    [int]$Pr = 0,
    [int]$WaitMinutes = 45,
    [string]$Repo = 'root/Winku',
    [string]$Gitea = 'http://127.0.0.1:3030',
    [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$token = [Environment]::GetEnvironmentVariable('GITEA_TOKEN', 'User')
if (-not $token) { Write-Output 'GITEA_TOKEN is not set for this user.'; exit 2 }
$headers = @{ Authorization = "token $token" }

$view = @('pr', 'view')
if ($Pr -gt 0) { $view += "$Pr" }
$view += @('--repo', 'racstan/Winku', '--json', 'number,headRefOid,state')
$info = & gh @view | ConvertFrom-Json
if ($info.state -ne 'OPEN') { Write-Output "PR $($info.number) is $($info.state), not open."; exit 2 }
$sha = $info.headRefOid
$short = $sha.Substring(0, 7)

$deadline = (Get-Date).AddMinutes($WaitMinutes)
while ($true) {
    $run = (Invoke-RestMethod "$Gitea/api/v1/repos/$Repo/actions/runs?head_sha=$sha&limit=20" -Headers $headers -TimeoutSec 60).workflow_runs |
        Where-Object { $_.head_sha -eq $sha } | Sort-Object id -Descending | Select-Object -First 1

    if ($run -and $run.status -eq 'completed') {
        if ($run.conclusion -ne 'success') {
            Write-Output "NOT merging: Gitea run $($run.id) for $short finished '$($run.conclusion)'."
            exit 1
        }
        Write-Output "Gitea run $($run.id) for $short is green."
        break
    }

    if ($CheckOnly) {
        $state = if ($run) { $run.status } else { 'no run yet (push the branch to the gitea remote)' }
        Write-Output "NOT merging: $state."
        exit 1
    }
    if ((Get-Date) -gt $deadline) {
        Write-Output "NOT merging: no finished run for $short within $WaitMinutes minutes."
        exit 1
    }
    Start-Sleep -Seconds 30
}

if ($CheckOnly) { Write-Output 'Green: safe to merge.'; exit 0 }
gh pr merge $info.number --repo racstan/Winku --merge
