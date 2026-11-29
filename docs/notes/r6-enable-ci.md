# R6 CI publication

R5-C-06. The helper fetches the tip of origin/main into its tracking ref and prepares a detached worktree there. It uses the template blob committed in the owner's clean main checkout. Before pushing, it verifies the candidate's sole parent and complete tree against the fetched commit plus the one workflow file. The explicit push refspec names only main and disables automatic tag following.

R5-C-07. Hooks, dependency installation and verification run inside the temporary checkout. Exit, interrupt and termination handlers remove it. A failed push leaves the candidate at `refs/enable-ci/pending`. A rerun checks the parent and tree again and reuses the exact commit when they match. A new remote tip requires a fresh candidate.

R5-C-08. GitHub CLI 2.106 supports active-account JSON status. The helper checks account state and whole classic scope names. Missing scopes metadata defers permission checking to Git, which prints the server's rejection. The browser refresh suggestion requires evidence of a stored OAuth login. The older active-only text interface is supported as a fallback.

R5-C-09. An identical remote workflow blob succeeds immediately. A different file requires owner review. Run listings select ci.yml on main.

## Verification

Run `bash scripts/tests/enable-ci.test.sh` for the standalone offline suite. Git accepts only file transport in the suite. Each scenario uses its own bare origin and the gh stub checks the requested arguments.

The suite covers local main ahead, active OAuth and PAT scopes, environment tokens, inactive accounts, invalid authentication, legacy status output, commit-hook failure and rerun, INT and TERM, identical and different remote workflows, and rejected pushes followed by retries on unchanged and advanced remote tips. A separate local bare-repository rehearsal used the project template, locked npm dependencies, and the real verification script.

## Proposed DECISIONS.md line

Publish CI from the fetched origin/main in an isolated worktree and retain a rejected workflow commit locally for a verified retry.

## Proposed MORNING.md wording

Temiz bir `main` dalında `scripts/enable-ci.sh` çalıştırın. Betik testleri çalıştırır ve yalnızca CI dosyasını yayımlar. GitHub izninin kapsamı okunamıyorsa gönderimi dener. İzin hatasında ekrandaki Git mesajına bakın. Betik kullandığınız giriş için izin yenileme komutu önerirse çalıştırın ve yeniden deneyin. Gönderim reddedilirse hazırlanan commit bilgisayarınızda saklanır. Uzakta farklı bir CI dosyası varsa önce dosyaları karşılaştırın. Başarılı olunca yerel dalı eşitlemek için ekranda gösterilen adımları izleyin.
