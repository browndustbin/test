@echo off
setlocal
cd /d "%~dp0"

rem Deploy the static site by committing the current tree and pushing it.
rem GitHub Actions (.github/workflows/pages.yml) publishes the pushed commit.
rem The site itself is hosted by GitHub Pages and has nothing local to stop.

set "PUSHLOG=%TEMP%\vtp7-push.txt"

where git >nul 2>&1
if errorlevel 1 (
    echo Git is required. Install it from https://git-scm.com/ and try again.
    pause
    exit /b 1
)

git rev-parse --is-inside-work-tree >nul 2>&1
if errorlevel 1 (
    echo This folder is not a git repository.
    pause
    exit /b 1
)

rem symbolic-ref also works before the first commit, where rev-parse says HEAD.
set "BRANCH="
for /f "delims=" %%b in ('git symbolic-ref --short -q HEAD 2^>nul') do set "BRANCH=%%b"
if not defined BRANCH set "BRANCH=main"

rem An "origin" remote can exist with an empty URL, which makes every push fail
rem before Git asks for credentials. Treat that as "not configured" as well.
set "ORIGIN_URL="
for /f "delims=" %%u in ('git config --get remote.origin.url 2^>nul') do set "ORIGIN_URL=%%u"
if defined ORIGIN_URL goto have_remote

git remote remove origin >nul 2>&1

echo No GitHub repository is connected to this folder yet.
echo Opening https://github.com/new in your browser.
echo.
echo On that page: sign in if asked, choose a name such as vtp7, pick Public,
echo leave "Add a README", ".gitignore" and "license" unchecked, then click
echo "Create repository".
echo Copy the address GitHub shows you, for example:
echo     https://github.com/YOUR-USERNAME/vtp7.git
echo.
start "" "https://github.com/new"

:ask_url
set "REPO_URL="
set /p REPO_URL=Repository URL: 
rem Test for empty input before the quote strip: expanding %VAR:"=% while the
rem variable is undefined swallows the following lines.
if not defined REPO_URL goto no_url
set REPO_URL=%REPO_URL:"=%
if not defined REPO_URL goto no_url
echo %REPO_URL% | findstr /i /c:"github.com" >nul 2>&1
if errorlevel 1 goto bad_url
echo %REPO_URL% | findstr /i /c:"/tree/" /c:"/blob/" /c:"/commit/" /c:"/actions" /c:"/issues" >nul 2>&1
if not errorlevel 1 goto nested_url
git remote remove origin >nul 2>&1
git remote add origin "%REPO_URL%" >nul 2>&1
if errorlevel 1 goto bad_url
set "ORIGIN_URL=%REPO_URL%"
echo.
goto have_remote

:bad_url
echo That is not a GitHub repository URL.
echo It should start with https://github.com/ and name the repository.
goto ask_url

:nested_url
echo That address is a page inside the repository. Use the repository itself:
echo     https://github.com/YOUR-USERNAME/YOUR-REPO.git
goto ask_url

:no_url
echo.
echo No URL entered; nothing was pushed.
pause
exit /b 1

:have_remote
echo Repository: %ORIGIN_URL%
echo.
rem A dry-run push needs something to push, so a repository without commits
rem skips the access check and signs in on the real push instead.
git rev-parse --verify -q HEAD >nul 2>&1
if errorlevel 1 goto no_commits
echo Checking that you can push to it.
echo If a browser window opens, sign in to GitHub and approve the request.
git push --dry-run origin "%BRANCH%" > "%PUSHLOG%" 2>&1
if errorlevel 1 goto access_failed
goto access_ok

:no_commits
echo This folder has no commits yet, so the first one will be pushed.
goto access_ok

:access_failed
set "FAILED_STEP=Git could not confirm that you can push to %ORIGIN_URL%. Nothing was committed or pushed."
goto failure_report

:access_ok
echo.
echo Access confirmed.

rem Empty values count as missing: "git config --get" succeeds for them, so read
rem the values instead of checking the exit code.
set "GIT_NAME="
for /f "delims=" %%n in ('git config --get user.name 2^>nul') do set "GIT_NAME=%%n"
set "GIT_EMAIL="
for /f "delims=" %%e in ('git config --get user.email 2^>nul') do set "GIT_EMAIL=%%e"
if defined GIT_NAME if defined GIT_EMAIL goto identity_ready

echo.
echo Git needs a name and email before it can create commits.
echo Use the email address on your GitHub account so commits are linked to you.
echo.
if defined GIT_NAME goto ask_email
set "NEW_NAME="
set /p NEW_NAME=Your name: 
if not defined NEW_NAME set "NEW_NAME=vtp7 user"
git config user.name "%NEW_NAME%"
:ask_email
set "NEW_EMAIL="
set /p NEW_EMAIL=Your GitHub email: 
if not defined NEW_EMAIL (
    echo An email address is required; nothing was pushed.
    pause
    exit /b 1
)
git config user.email "%NEW_EMAIL%"
echo.

:identity_ready
where node >nul 2>&1
if not errorlevel 1 (
    echo Running the test suite...
    call npm test
    if errorlevel 1 (
        echo Tests failed; nothing was pushed.
        pause
        exit /b 1
    )
)

git add -A
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "Deploy vtp7 site"
    if errorlevel 1 (
        echo Could not create the deploy commit.
        pause
        exit /b 1
    )
) else (
    echo No file changes to commit.
)

echo Pushing %BRANCH% to origin...
git push -u origin "%BRANCH%" > "%PUSHLOG%" 2>&1
if errorlevel 1 goto push_failed

del "%PUSHLOG%" >nul 2>&1
echo.
echo Done. GitHub Actions is deploying the site.
echo.
echo 1. Open the repository's Actions tab and wait for the green check.
echo 2. If the deploy fails, open Settings, then Pages, and set Source to
echo    "GitHub Actions", then re-run the workflow from the Actions tab.
echo 3. The live address is shown at the top of Settings, then Pages.
rem Give the final message five seconds, then close automatically.
timeout /t 5 /nobreak >nul 2>&1
exit /b 0

:push_failed
set "FAILED_STEP=The push to %ORIGIN_URL% failed."
goto failure_report

:failure_report
echo.
echo %FAILED_STEP%
echo.
echo Git said:
echo ---------------------------------------------------------------
type "%PUSHLOG%"
echo ---------------------------------------------------------------
echo.
findstr /i /c:"Authentication failed" /c:"could not read Username" /c:"terminal prompts disabled" /c:"Permission to" /c:"Permission denied" /c:"publickey" /c:"403" /c:"Repository not found" /c:"Support for password authentication was removed" "%PUSHLOG%" >nul 2>&1
if not errorlevel 1 goto fix_auth
findstr /i /c:"non-fast-forward" /c:"fetch first" /c:"rejected" /c:"does not appear to be a git repository" /c:"Could not resolve host" "%PUSHLOG%" >nul 2>&1
if not errorlevel 1 goto fix_remote
echo See README.md, section "If the first deploy fails", or run this to see the
echo same message in a terminal:
echo     git push origin %BRANCH%
pause
exit /b 1

:fix_auth
echo Git could not sign in to GitHub.
echo.
echo - If a browser window opened, finish the sign-in and run this file again.
echo - If none opened, clear the saved sign-in and try again:
echo       git credential-manager github logout
echo - Or use a personal access token: GitHub, Settings, Developer settings,
echo   Personal access tokens, Tokens (classic), tick "repo", then paste the
echo   token when Git asks for a password.
pause
exit /b 1

:fix_remote
echo The repository could not be reached, or it already holds commits that are
echo not in this folder.
echo.
echo - Check the address: %ORIGIN_URL%
echo - If you created it with a README or license, merge it first:
echo       git pull --rebase origin %BRANCH%
echo - To point at another repository:
echo       git remote set-url origin https://github.com/USERNAME/REPO.git
pause
exit /b 1
