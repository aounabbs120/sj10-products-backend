@echo off
echo ====================================
echo   [1/2] Updating p1...
echo ====================================
ssh -o ConnectTimeout=12 p1 "cd ~/sj10-products-backend && ./update.sh"
if errorlevel 1 (
    echo [ERROR] p1 UPDATE FAILED!
) else (
    echo [OK] p1 UPDATED!
)

echo.
echo ====================================
echo   [2/2] Updating p2...
echo ====================================
ssh -o ConnectTimeout=12 p2 "cd ~/sj10-products-backend && ./update.sh"
if errorlevel 1 (
    echo [ERROR] p2 UPDATE FAILED!
) else (
    echo [OK] p2 UPDATED!
)
echo.
echo DONE!