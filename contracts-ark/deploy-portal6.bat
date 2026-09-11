@echo off
setlocal enabledelayedexpansion

REM ===========================================================================
REM  Portal #6 - ArgusV4Portal6, the per-launch quote allowlist - deploy.
REM
REM  Run from anywhere:  deploy-portal6.bat
REM  From PowerShell:    .\deploy-portal6.bat   (from contracts-ark)
REM
REM  WHAT THIS DOES NOT DO: it does not decide anything. Every value that
REM  becomes permanent is pinned in script\DeployPortal6.s.sol and checked
REM  three ways by its preflight - against .env, against the script's own
REM  INTENDED_* constants, and against live Portal #5 - and the preflight
REM  REFUSES to broadcast if any of them disagree. This file only runs the
REM  steps in the one order that works, and stops at the first one that fails.
REM
REM  THE ORDER IS THE POINT: freeze, build, simulate, broadcast. A freeze taken
REM  after a broadcast records whatever the working tree happened to hold,
REM  which is how Portals #1 to #4 ended up irreproducible.
REM ===========================================================================

cd /d "%~dp0"

echo.
echo ===========================================================================
echo  Portal #6 deploy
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
REM  The keystore is argusV4Deployer, NOT arkDeployer - the same one that
REM  deployed Portal #5. Getting this wrong reads as "Keystore file ... does
REM  not exist", which looks like a missing wallet and is a missing LETTER.
set "ACCOUNT=argusV4Deployer"
set "DEPLOYER=0x7d613c6316eDe9d257f3BF512777Cb4Ea4A6beE4"

if not exist "%USERPROFILE%\.foundry\keystores\%ACCOUNT%" (
  echo [FATAL] No keystore named "%ACCOUNT%".
  echo         Available:
  dir /b "%USERPROFILE%\.foundry\keystores" 2>nul
  echo.
  echo         Import one with:  cast wallet import %ACCOUNT% --interactive
  goto :fail
)

REM --- the .env -------------------------------------------------------------
REM  --rpc-url arc resolves ARC_RPC_URL from it, and the script reads the four
REM  ARGUS_V4_HOOKED_* values Portal #5 read. Portal #6 uses the SAME values,
REM  so the file Portal #5 was deployed with is the right one.
if not exist ".env" (
  echo [FATAL] No .env in %CD%
  echo         It must set ARC_RPC_URL, ARGUS_V4_HOOKED_TREASURY,
  echo         ARGUS_V4_HOOKED_TREASURY_BPS, ARGUS_V4_HOOKED_DEV_BUY_MAX_BPS and
  echo         ARGUS_V4_HOOKED_ADMIN - the same values Portal #5 was deployed with.
  echo         Copy contracts-ark\.env from the arc-chain checkout into this folder.
  goto :fail
)

REM --- every parameter, before anything runs --------------------------------
echo  WHAT WILL BE DEPLOYED. Every value is pinned in script\DeployPortal6.s.sol.
echo.
echo    chain            Arc mainnet 5042, via --rpc-url arc = ARC_RPC_URL in .env
echo    deployer         %DEPLOYER%  keystore %ACCOUNT%
echo.
echo    admin            0xf5A088fd51f93f798AD3f11e13B737DeD990eeEB  2-of-3 Safe, immutable
echo    treasury         0x934DEA9Ab179De155db10519aA89a8C418C50705  immutable
echo    treasuryBps      1000 = 10 percent                            immutable
echo    devBuyMaxBps     10000 = supply cap OFF                       immutable
echo    timelockDelay    4 hours - the FLOOR forever, it can only be raised
echo    default quote    0x3600000000000000000000000000000000000000  Arc USDC, approved at deploy, not revocable
echo.
echo    PoolManager      0x8366a39CC670B4001A1121B8F6A443A643e40951
echo    PositionManager  0x6049c9a0e26405C0985f9E3685C87d0aE917f82B
echo    StateView        0xF3334192D15450CdD385c8B70e03f9A6bD9E673b
echo.
echo    ArgusV4DevBuyERC20      NEW     linked library, CREATE2 at 0x9f47a3546208315F03720fd3c86e1339Aff139DF
echo    ArgusV4LaunchConfig     NEW     this line's own reward registry, NOT Portal #5's
echo    ArgusV4LaunchToken6     NEW     its constructor creates ArgusV4RewardTracker6
echo    ArgusV4HookedSplitter6  NEW     pays every payout as an ERC-20
echo    ArgusV4Portal6          NEW     its constructor deploys its own hook code store
echo    ArgusV4HookedLocker     REUSED  0xb2eD8112Db1bc11F7e7AB7969C2a9d1f819Cfc6A  Portal #5's, byte-identical
echo    ArgusV4Curve            LINKED  0x307a733ad8816827aBD271ca5aa67C71E64d5C18  already on chain
echo.
echo    Treasury, both bps and the admin must ALSO equal live Portal #5's, or
echo    the preflight refuses. The hook must be Portal #5's hook, 0x20806181.
echo.

REM ===========================================================================
echo [1/6] Freezing the tree. This is a GATE, not a record.
echo       It refuses on a dirty tree, on a SHA the remote has never seen,
echo       and on eight other things. Nothing is written if it refuses.
echo.
node tools\v4-hooked-deploy\freeze-tree.mjs --line portal6 --out ..\freeze-portal6.json
if errorlevel 1 (
  echo.
  echo [STOPPED AT 1/6] The freeze refused. Read the reason above; it names
  echo                  the gate. Nothing was built and nothing was sent.
  echo.
  echo   G1 dirty tree      - commit contracts-ark/ first
  echo   G3 not on remote   - git push origin feat/portal6-quote-allowlist
  echo   G7 G10 .env        - a value is missing, or is not what the script pins
  goto :fail
)
echo.
echo       Frozen. Record written to ..\freeze-portal6.json
echo.

REM ===========================================================================
echo [2/6] Building.
echo.
echo       NEVER pass --libraries here. It moves the hook creation code and both
echo       library addresses with no change in byte length. The script refuses
echo       to run under it, preflight P0.
echo.
forge build
if errorlevel 1 (
  echo.
  echo [STOPPED AT 2/6] Build failed. Nothing was sent.
  goto :fail
)
echo.

REM ===========================================================================
echo [3/6] SIMULATING against the live chain. Nothing is sent, no key is used.
echo.
forge script script\DeployPortal6.s.sol --rpc-url arc --sender %DEPLOYER%
if errorlevel 1 (
  echo.
  echo [STOPPED AT 3/6] The simulation failed or a preflight / postflight
  echo                  assertion fired. Its message names what. Nothing was sent.
  goto :fail
)
echo.
echo       Read the SIMULATED report above: every address, every value read back,
echo       and "Estimated amount required" - that is USDC, Arc's gas token.
echo.

REM ===========================================================================
echo [4/6] BROADCAST. This is the irreversible one.
echo.
echo       Permanent with no setter: treasury, treasuryBps, devBuyMaxBps, the
echo       admin, the token implementation, and both library addresses.
echo.
echo       The whole script is simulated again first and every assertion runs
echo       inside that simulation, so a wrong wiring aborts with NOTHING
echo       broadcast. That is why --skip-simulation and --resume are not used
echo       here and must not be added.
echo.
set /p "GO=Type DEPLOY to broadcast, anything else to stop: "
if /i not "!GO!"=="DEPLOY" (
  echo.
  echo Stopped. Nothing was sent. The freeze record is still valid; re-run
  echo this script when you are ready.
  goto :done
)
echo.
forge script script\DeployPortal6.s.sol --rpc-url arc --broadcast --slow --account %ACCOUNT%
if errorlevel 1 (
  echo.
  echo [STOPPED AT 4/6] The deploy failed or was refused.
  echo                  If a preflight assertion fired, NOTHING was broadcast.
  goto :fail
)
echo.

REM ===========================================================================
echo [5/6] READ THE BANNER ABOVE BEFORE GOING ON.
echo.
echo       "=== Argus Portal #6: DEPLOYED (broadcast) ==="
echo            real. Transactions were sent.
echo.
echo       "=== Argus Portal #6: SIMULATED - NOTHING WAS DEPLOYED ==="
echo            nothing exists.
echo.
pause

REM ===========================================================================
echo.
echo [6/6] The provenance block, to paste into DEPLOYED.md beside the addresses.
echo.
node tools\v4-hooked-deploy\freeze-tree.mjs --line portal6 --format md
echo.

echo ===========================================================================
echo  Done. STILL TO DO BY HAND:
echo.
echo   1. Copy the address block and the provenance block above into
echo      DEPLOYED.md before you close this window.
echo   2. Re-read the live deployment against this tree, read-only:
echo        forge script script\DeployPortal6.s.sol --rpc-url arc --sig "verify(address)" PORTAL
echo        node tools\v4-hooked-deploy\verify-portal6-bytecode.mjs --rpc ARC_RPC --portal PORTAL
echo      The second compares every deployed byte with this tree's artifacts.
echo   3. Portal #6's launch() is a different ABI from Portal #5's - not payable,
echo      devBuyQuote plus quoteAsset, an 11-word launches() record. Do NOT put it
echo      first in DEPLOYED_PORTALS in ark-web/lib/arc.ts until ark-web speaks it.
echo      NEXT_PUBLIC_* is inlined at BUILD time, so a Railway variable will not
echo      move it.
echo   4. node tools\abi-bundle.mjs --verify
echo   5. Deploy the frontend from ark-web\ (NOT the repo root - the root
echo      deploys over potato.fm), then launch one throwaway USDC token.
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
