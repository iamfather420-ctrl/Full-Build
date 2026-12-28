package com.uarefake.solvex;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public final class PkceUtilTest {
    @Test public void challengeMatchesRfc7636Example() throws Exception {
        String verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", PkceUtil.challenge(verifier));
    }

    @Test public void randomVerifierIsUrlSafeAndWithinPkceBounds() throws Exception {
        String verifier = PkceUtil.randomToken(32);
        assertTrue(verifier.matches("[A-Za-z0-9_-]{43}"));
    }

    @Test public void stateComparisonRejectsMismatches() {
        assertTrue(PkceUtil.constantTimeEquals("state-1", "state-1"));
        assertFalse(PkceUtil.constantTimeEquals("state-1", "state-2"));
        assertFalse(PkceUtil.constantTimeEquals(null, "state-1"));
    }
}
