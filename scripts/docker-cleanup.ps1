# SANADI Docker maintenance — run from PowerShell in the project root.
# Safely reclaims disk space without touching active containers or volumes.

Write-Host '== SANADI Docker cleanup ==' -ForegroundColor Cyan

Write-Host 'Docker state before:' -ForegroundColor Yellow
docker system df

# Build cache from repeated `npm run build` / `npm test` in ephemeral node containers.
# This is usually the largest consumer; it is safe to remove and will be rebuilt on demand.
Write-Host 'Pruning build cache...' -ForegroundColor Yellow
docker builder prune -af

# Remove stopped containers and dangling images (never touches running services).
Write-Host 'Pruning stopped containers and dangling images...' -ForegroundColor Yellow
docker container prune -f
docker image prune -f

Write-Host 'Docker state after:' -ForegroundColor Yellow
docker system df

$drive = Get-PSDrive -Name C
Write-Host ("C: free {0:N2} GB / used {1:N2} GB" -f ($drive.Free / 1GB), ($drive.Used / 1GB)) -ForegroundColor Green
