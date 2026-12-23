### The installers show what they are doing

- `install.sh` and `install.ps1` show a progress bar with the size while they download, and end each step on one line. In a pipe or CI they print plain lines.
- `install.sh` offers to add vine to your PATH, in the profile your shell reads (zsh, bash or fish), and says at the end when a new terminal is needed. `VINE_NO_PATH=1` leaves the profile alone, as it does on Windows.
- Ctrl-C during the download stops cleanly, and leaves nothing behind.
