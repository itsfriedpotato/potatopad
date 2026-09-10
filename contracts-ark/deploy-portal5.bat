@echo off
setlocal enabledelayedexpansion

REM ===========================================================================
REM  Portal #5 - the settable-pointer hooked Portal - deploy, end to end.
REM
REM  Run from anywhere:  deploy-portal5.bat
REM
REM  WHAT THIS DOES NOT DO: it does not decide anything. Every value that
REM  becomes permanent is already pinned in script/DeployArgusV4Hooked.s.sol
REM  and cross-checked against .env by the preflight, which REFUSES to
REM  broadcast if the two disagree. This file only puts the steps in the one
REM  order that works, and stops at the first one that fails.
REM
REM  THE ORDER IS THE POINT AND IT IS THE HALF THAT KEEPS GETTING LOST.
REM  Freezing AFTER a broadcast records whatever the working tree happened to
REM  hold, which is the same mistake with an extra step. Portal #4's problem
REM  was never that nobody wrote a SHA down afterwards; it was that the tree
REM  which broadcast had never been committed, so there was no SHA to write.
REM ===========================================================================

cd /d "%~dp0"

echo.
echo ===========================================================================
echo  Portal #5 deploy
echo ===========================================================================
echo.

REM --- forge lives here and is not on PATH by default -----------------------
set "PATH=%PATH%;C:\Users\foxs3\.foundry\bin"

where forge >nul 2>&1
if errorlevel 1 (
  echo [FATAL] forge not found, even after adding C:\Users\foxs3\.foundry\bin
  echo         Install Foundry or fix the path at the top of this script.
  goto :fail
)
where node >nul 2>&1
if errorlevel 1 (
  echo [FATAL] node not found. The freeze gates are a node script.
  goto :fail
)

REM --- the wallet -----------------------------------------------------------
REM  The keystore is argusV4Deployer, NOT arkDeployer. Getting this wrong is
REM  the error "Keystore file ... does not exist", which reads like a missing
REM  wallet and is a missing LETTER. Deployer address is 0x7d613c63...
set "ACCOUNT=argusV4Deployer"

if not exist "%USERPROFILE%\.foundry\keystores\%ACCOUNT%" (
  echo [FATAL] No keystore named "%ACCOUNT%".
  echo         Available:
  dir /b "%USERPROFILE%\.foundry\keystores" 2>nul
  echo.
  echo         Import one with:  cast wallet import %ACCOUNT% --interactive
  goto :fail
)

REM ===========================================================================
echo [1/5] Freezing the tree. This is a GATE, not a record.
echo       It refuses on a dirty tree, on a SHA the remote has never seen,
echo       and on eight other things. Nothing is written if it refuses.
echo.
node tools\v4-hooked-deploy\freeze-tree.mjs --out ..\freeze-portal5.json
if errorlevel 1 (
  echo.
  echo [STOPPED AT 1/5] The freeze refused. Read the reason above; it names
  echo                  the gate. Nothing was built and nothing was sent.
  echo.
  echo   G1 dirty tree      - commit contracts-ark/ first
  echo   G3 not on remote   - git push origin arc-chain
  goto :fail
)
echo.
echo       Frozen. Record written to ..\freeze-portal5.json
echo.

REM ===========================================================================
echo [2/5] Building.
echo.
echo       NEVER pass --libraries here. It moves the CREATE2 address of BOTH
echo       delegatecall libraries AND the hook, with identical byte length, so
echo       only the 53-byte CBOR trailer differs and a length check beside a
echo       hash cannot see it. The script refuses to run under it (preflight
echo       P0), which is the only reason that trap is survivable.
echo.
forge build
if errorlevel 1 (
  echo.
  echo [STOPPED AT 2/5] Build failed. Nothing was sent.
  goto :fail
)
echo.
echo       Built. Lint warnings above are expected and are almost all in
echo       test/, not in the contracts being deployed.
echo.

REM ===========================================================================
echo [3/5] BROADCAST. This is the irreversible one.
echo.
echo       Everything below becomes permanent with no setter:
echo         treasury, treasury split, dev-buy ceiling, the pointer admin,
echo         and the two delegatecall library addresses.
echo.
echo       The preflight runs inside the simulation, so a wrong wiring aborts
echo       with NOTHING broadcast. That is why --skip-simulation and --resume
echo       are not used here and must not be added.
echo.
set /p "GO=Type DEPLOY to broadcast, anything else to stop: "
if /i not "!GO!"=="DEPLOY" (
  echo.
  echo Stopped. Nothing was sent. The freeze record is still valid; re-run
  echo this script when you are ready.
  goto :done
)
echo.
forge script script\DeployArgusV4Hooked.s.sol --rpc-url arc --broadcast --slow --account %ACCOUNT%
if errorlevel 1 (
  echo.
  echo [STOPPED AT 3/5] The deploy failed or was refused.
  echo                  If a preflight assertion fired, NOTHING was broadcast.
  goto :fail
)
echo.

REM ===========================================================================
echo [4/5] READ THE BANNER ABOVE BEFORE GOING ON.
echo.
echo       "=== Argus v4: launchpad infrastructure DEPLOYED (broadcast) ==="
echo            real. Transactions were sent.
echo.
echo       "=== Argus v4: SIMULATED - NOTHING WAS DEPLOYED ==="
echo            nothing exists. The five addresses it printed are not even the
echo            ones a later broadcast would produce, because a CREATE address
echo            follows the deployer nonce and the nonce moves.
echo.
pause

REM ===========================================================================
echo.
echo [5/5] The provenance block, to paste into DEPLOYED.md beside the addresses.
echo.
node tools\v4-hooked-deploy\freeze-tree.mjs --format md
echo.

echo ===========================================================================
echo  Done. STILL TO DO BY HAND:
echo.
echo   1. Copy the address block and the provenance block above into
echo      DEPLOYED.md before you close this window.
echo   2. Put the new Portal FIRST in DEPLOYED_PORTALS in
echo      ark-web/lib/arc.ts. Index 0 is ARGUS_LAUNCH_PORTAL, so position is
echo      what moves new launches. Do NOT use a Railway variable for this:
echo      NEXT_PUBLIC_* is inlined at BUILD time and ark-web/Dockerfile
echo      declares no ARG for it, so the variable would never reach the build
echo      and the app would silently keep using the old list.
echo   3. node tools\abi-bundle.mjs --verify
echo   4. Deploy the frontend from ark-web\ (NOT the repo root - the root
echo      deploys over potato.fm), then launch one throwaway token to prove
echo      the hook, splitter and locker all wire up.
echo ===========================================================================
goto :done

:fail
echo.
echo ===========================================================================
echo  FAILED. Nothing further was attempted.
echo ===========================================================================
endlocal
exit /b 1

:done
endlocal
exit /b 0
