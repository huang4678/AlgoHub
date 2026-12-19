@echo off
setlocal
cd /d "%~dp0"
pushd ..\frontend
call npm ci || exit /b 1
call npm run build || exit /b 1
popd
pushd ..\backend
call mvn clean package dependency:copy-dependencies -DincludeScope=runtime || exit /b 1
popd
if not exist runtime\bin\javaw.exe (echo Please put a Windows x64 Java 17 runtime in packaging\runtime & exit /b 1)
if not exist lib mkdir lib
copy /y ..\backend\target\AlgoHub.jar . || exit /b 1
copy /y ..\backend\target\dependency\*.jar lib\ || exit /b 1
makensis setup.nsi || exit /b 1
copy /y AlgoHub-Setup.exe ..\release\
