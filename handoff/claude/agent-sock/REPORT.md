# agent.sock EINVAL fix (accepted by VP 2026-11-28)

The patch (agent-sock.patch) is against the 2.9.19 release. Port it onto 2.9.21 and release as 2.9.22.

- Bug: on Termux, `chronos executor unlock` failed with listen EINVAL. The socket path was 109 bytes, over the
  107-byte limit.
- Fix: the socket moves to ~/.chronos/agent/a-<sha256(realpath(dataDir))[0:12]>.sock, which is 67 bytes on Termux.
  If that is too long, fall back to tmpdir, then $PREFIX/tmp (Termux empties it whenever the app restarts). If
  nothing fits, refuse with a plain TMPDIR fix.
- The folder is exactly 700. Refused: a symlink, a non-directory, a folder owned by someone else, one open to
  others, or a parent others can write to without the sticky bit. The engine also refuses to connect through an
  unsafe folder.
- An old data/keystore/agent.sock is handled safely: a live agent is asked to stop, a dead one is unlinked only
  if it really is a socket, and any other file is quarantined, never deleted.
- EINVAL, EADDRINUSE and EACCES are reported as plain sentences with a fix.
- The gas cap check now refuses a missing or zero max fee.
- Tests: keyagent 12/12. 17 planted bugs (keyagent-sock-mutants.md), all caught.
- docs/OPERATIONS.md has 11 troubleshooting rows; docs/SECURITY.md updated.
- To do at release: re-seal keyagent.cjs and run `chronos docs`.
