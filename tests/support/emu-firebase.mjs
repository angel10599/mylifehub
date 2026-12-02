// Stands in for src/lib/firebase.ts during emulator tests: the test points `db` at whichever
// signed-in user's Firestore client it is acting as. ES module live binding keeps it current.
export let db = null;
export function setDb(next) { db = next; }

// Account deletion (src/data/accountDeletion.ts) re-authenticates with Google through this.
export const googleProvider = null;
