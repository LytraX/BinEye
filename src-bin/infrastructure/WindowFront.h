#pragma once

// A window of the app brought to the front (HWND, NSWindow*, GtkWidget*). In front, never kept
// there, and only by what each system offers programs for it: a system may refuse, so what came of
// it is asked afterwards. On the UI thread.

namespace WindowFront {

/// To the front, restored if it's minimized, with the focus, as far as the system lets it
void raise(void* window);

/// Whether it's the one the user works in now. The system may take a moment after `raise`
bool isFront(void* window);

/// Asks for the user's attention where `isFront` is false: its taskbar button flashes, its Dock
/// icon jumps
void askAttention(void* window);

/// `front`, when it has the focus, keeps it while `opening`, created and not shown yet, comes up
/// without it. Only Wayland needs it: the other systems can show a window without the focus
void stayInFront(void* front, void* opening);

} // namespace WindowFront
