export class ClipboardManager {
  /**
   * Writes text to the clipboard.
   * Tries to use the native backend binding first, then falls back to the web API.
   */
  async writeText(text: string): Promise<boolean> {
    // Try native backend first
    if (window.clipboardWriteText) {
      try {
        const result = await window.clipboardWriteText(text);
        if (result.success) {
          return true;
        }
        console.warn('Native clipboard write failed:', result.error);
      } catch (error) {
        console.warn('Error calling native clipboard binding:', error);
        // Continue to Web API fallback
      }
    }

    // Fallback to Web API
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        console.warn('Web clipboard write failed:', error);
        // Continue to legacy method
      }
    }

    // Fallback for older browsers or non-secure contexts (if needed)
    // This is a last resort and might not work in all environments
    try {
      const textArea = document.createElement('textarea');
      textArea.value = text;

      // Ensure it's not visible but part of the DOM
      textArea.style.position = 'fixed';
      textArea.style.left = '-9999px';
      textArea.style.top = '0';
      document.body.appendChild(textArea);

      textArea.focus();
      textArea.select();

      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);

      if (!successful) {
        console.warn('Legacy clipboard copy command was unsuccessful');
      }

      return successful;
    } catch (error) {
      console.warn('Legacy clipboard write failed:', error);
      return false;
    }
  }
}

export const clipboardManager = new ClipboardManager();
