@echo off
setlocal
cd /d "%~dp0"

rem Deploy the static site by committing the current tree and pushing it.
rem GitHub Actions (.github/workflows/pages.yml) publishes the pushed commit.
rem The site itself is hosted by GitHub Pages and has nothing local to stop.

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

set "ORIGIN_URL="
for /f "delims=" %%u in ('git config --get remote.origin.url 2^>nul') do set "ORIGIN_URL=%%u"
if not defined ORIGIN_URL (
    echo No "origin" remote is configured yet.
    echo Opening https://github.com/new so you can create an empty repository.
    echo Use any name you like, leave README/.gitignore/license unchecked, and click Create.
    start "" "https://github.com/new"
    echo.
    set /p REPO_URL=Paste the new repository URL here: 
    if not defined REPO_URL (
        echo No URL entered; nothing was pushed.
        pause
        exit /b 1
    )
    git remote remove origin >nul 2>&1
    git remote add origin "%REPO_URL%"
    if errorlevel 1 (
        echo Could not add that remote. Check the URL and try again.
        pause
        exit /b 1
    )
)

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

git config user.email >nul 2>&1
if errorlevel 1 (
    echo Git needs a name and email before it can create commits.
    echo Use the email address on your GitHub account so commits are linked to you.
    echo.
    set /p GIT_NAME=Your name: 
    set /p GIT_EMAIL=Your GitHub email: 
    if not defined GIT_NAME set "GIT_NAME=vtp7 user"
    if not defined GIT_EMAIL (
        echo An email address is required; nothing was pushed.
        pause
        exit /b 1
    )
    git config user.name "%GIT_NAME%"
    git config user.email "%GIT_EMAIL%"
)

for /f "delims=" %%b in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%b"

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
git push origin %BRANCH%
if errorlevel 1 (
    echo Push failed. Check your credentials and remote, then try again.
    pause
    exit /b 1
)

echo Done. GitHub Actions is deploying the site.
echo Open the repository's Actions tab and wait for the green check.
echo If the deploy fails, open Settings -^> Pages and set Source to "GitHub Actions",
echo then re-run the workflow from the Actions tab.
echo The live URL will be https://YOUR-USERNAME.github.io/YOUR-REPO/
pause
exit /b 0
