using System;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;

[assembly: AssemblyTitle("HeyST Studio Süreç Koruması")]
[assembly: AssemblyDescription("Kendi yerel yapay zekâ (GGUF) modellerinizle çalışan, çevrimdışı rol yapma uygulaması")]
[assembly: AssemblyCompany("Ridvan Turgut")]
[assembly: AssemblyProduct("HeyST Studio")]
[assembly: AssemblyCopyright("Copyright © 2026 HeyST Studio")]
[assembly: AssemblyVersion("0.2.3.0")]
[assembly: AssemblyFileVersion("0.2.3.0")]

namespace HeyStGuard
{
    internal static class Program
    {
        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        private const uint PROCESS_SET_QUOTA = 0x0100;
        private const uint PROCESS_TERMINATE = 0x0001;
        private const uint SYNCHRONIZE = 0x00100000;
        private const uint INFINITE = 0xFFFFFFFF;

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(
            IntPtr hJob, int infoType, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool TerminateJobObject(IntPtr hJob, uint uExitCode);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private static readonly object _sync = new object();
        private static IntPtr _jobHandle = IntPtr.Zero;
        private static int _exiting = 0;

        private static void WriteReply(string text)
        {
            try
            {
                lock (_sync)
                {
                    Console.Out.WriteLine(text);
                    Console.Out.Flush();
                }
            }
            catch { }
        }

        private static void TerminateAndExit(int code)
        {
            if (Interlocked.Exchange(ref _exiting, 1) != 0) return;

            IntPtr job = IntPtr.Zero;
            lock (_sync)
            {
                job = _jobHandle;
                _jobHandle = IntPtr.Zero;
                if (job != IntPtr.Zero)
                {
                    try { TerminateJobObject(job, 0); } catch { }
                    try { CloseHandle(job); } catch { }
                }
            }
            Environment.Exit(code);
        }

        private static IntPtr CreateKillOnCloseJob(out int win32Err, out string failedStep)
        {
            win32Err = 0;
            failedStep = "";
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero)
            {
                win32Err = Marshal.GetLastWin32Error();
                failedStep = "CreateJobObject";
                return IntPtr.Zero;
            }

            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, ptr, (uint)size))
                {
                    win32Err = Marshal.GetLastWin32Error();
                    failedStep = "SetInformationJobObject";
                    CloseHandle(job);
                    return IntPtr.Zero;
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
            return job;
        }

        private static void WatchParent(uint parentPid)
        {
            IntPtr hParent = OpenProcess(SYNCHRONIZE, false, parentPid);
            if (hParent == IntPtr.Zero)
            {
                TerminateAndExit(0);
                return;
            }
            try { WaitForSingleObject(hParent, INFINITE); }
            finally { CloseHandle(hParent); }
            TerminateAndExit(0);
        }

        private static bool AssignPid(uint pid, out string err)
        {
            err = "";
            IntPtr hProc = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid);
            if (hProc == IntPtr.Zero)
            {
                int openErr = Marshal.GetLastWin32Error();
                err = "OpenProcess basarisiz (" + openErr.ToString() + ")";
                return false;
            }
            try
            {
                lock (_sync)
                {
                    if (_jobHandle == IntPtr.Zero)
                    {
                        err = "Job handle yok";
                        return false;
                    }
                    if (!AssignProcessToJobObject(_jobHandle, hProc))
                    {
                        int assignErr = Marshal.GetLastWin32Error();
                        err = "AssignProcessToJobObject basarisiz (" + assignErr.ToString() + ")";
                        return false;
                    }
                    return true;
                }
            }
            finally { CloseHandle(hProc); }
        }

        private static int Main(string[] args)
        {
            int win32Err;
            string failedStep;
            _jobHandle = CreateKillOnCloseJob(out win32Err, out failedStep);
            if (_jobHandle == IntPtr.Zero)
            {
                WriteReply("FATAL " + failedStep + " failed " + win32Err.ToString());
                return 2;
            }

            uint parentPid = 0;
            if (args.Length >= 1 && uint.TryParse(args[0], out parentPid) && parentPid > 0)
            {
                Thread watcher = new Thread(delegate() { WatchParent(parentPid); });
                watcher.IsBackground = true;
                watcher.Start();
            }

            WriteReply("READY");

            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length == 0) continue;

                if (line.StartsWith("ASSIGN "))
                {
                    uint pid;
                    string pidStr = line.Substring(7).Trim();
                    if (!uint.TryParse(pidStr, out pid) || pid == 0)
                    {
                        WriteReply("ERR 0 gecersiz pid");
                        continue;
                    }
                    string err;
                    if (AssignPid(pid, out err)) WriteReply("OK " + pid.ToString());
                    else WriteReply("ERR " + pid.ToString() + " " + err);
                }
                else if (line == "KILLALL" || line == "QUIT")
                {
                    WriteReply("BYE");
                    TerminateAndExit(0);
                    return 0;
                }
            }

            TerminateAndExit(0);
            return 0;
        }
    }
}
