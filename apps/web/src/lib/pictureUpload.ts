/** The full picture is enough when a small copy has no space. */
export async function uploadPictureCopies(
  full: () => Promise<void>,
  small: () => Promise<void>,
  smallSpaceFull: (error: unknown) => boolean
): Promise<void> {
  await full();
  try {
    await small();
  } catch (error) {
    if (!smallSpaceFull(error)) throw error;
  }
}
