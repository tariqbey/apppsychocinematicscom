import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.89.0";
import { checkRateLimit, rateLimitResponse } from "../_shared/rate-limiter.ts";
import { safeErrorResponse } from "../_shared/error-handler.ts";
import { baseCostDollars as priceFor, dollarsToCredits, MARKUP_DOLLARS } from "../_shared/credits.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const logStep = (step: string, details?: any) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[DEDUCT-CREDITS] ${step}${detailsStr}`);
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    logStep("Function started");

    const { mediaType, duration, resolution, model } = await req.json();
    logStep("Request params", { mediaType, duration, resolution, model });

    if (!mediaType) {
      return new Response(JSON.stringify({ error: "Media type is required", code: "E1004" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false } }
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Authentication required", code: "E1001" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Use getClaims for ES256-signed JWTs (Lovable Cloud)
    const userClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } }
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await userClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims?.sub) {
      return new Response(JSON.stringify({ error: "Authentication failed", code: "E1001" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    
    const user = { id: claimsData.claims.sub, email: claimsData.claims.email };
    logStep("User authenticated", { userId: user.id });

    // Rate limiting: 30 requests per minute for deductions (expensive operations)
    const rateLimit = checkRateLimit(user.id, { maxRequests: 30, windowMs: 60000 });
    if (!rateLimit.allowed) {
      logStep("Rate limit exceeded", { userId: user.id });
      return rateLimitResponse(corsHeaders, rateLimit.resetIn);
    }

    // Check if user is admin (skip deduction)
    const { data: roleData } = await supabaseClient
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .single();

    if (roleData) {
      logStep("Admin user - skipping deduction");
      return new Response(JSON.stringify({
        success: true,
        isAdmin: true,
        creditsDeducted: 0,
        totalRemaining: 999999
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      });
    }

    // Price comes from the server's table only. A cost sent by the client is
    // ignored: it used to be trusted, which let a caller name their own price.
    const baseCostDollars = priceFor({ mediaType, duration, resolution, model });
    if (baseCostDollars <= 0) {
      return new Response(JSON.stringify({ error: "Unknown media type", code: "E1004" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Add markup to get total cost in dollars
    const totalCostDollars = baseCostDollars + MARKUP_DOLLARS;
    
    // Convert to credits (1 credit = $0.01)
    const creditsToDeduct = dollarsToCredits(totalCostDollars);
    
    logStep("Cost calculation", { 
      baseCostDollars, 
      markup: MARKUP_DOLLARS,
      totalCostDollars,
      creditsToDeduct, 
      mediaType 
    });

    // Get current usage/balance
    const { data: creditsData, error: creditsError } = await supabaseClient
      .from("production_credits")
      .select("*")
      .eq("user_id", user.id)
      .single();

    if (!creditsData) {
      return new Response(JSON.stringify({ error: "No credits available. Please subscribe first.", code: "E1009" }), {
        status: 402,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // All values in CREDITS
    const monthlyAllowanceUsed = Math.round(parseFloat(creditsData.monthly_allowance_used || 0));
    const monthlyAllowanceLimit = Math.round(parseFloat(creditsData.monthly_allowance_limit || 1000));
    const purchasedBalance = Math.round(parseFloat(creditsData.purchased_credits || 0));
    
    const remainingMonthlyAllowance = Math.max(0, monthlyAllowanceLimit - monthlyAllowanceUsed);
    const totalRemaining = remainingMonthlyAllowance + purchasedBalance;

    if (totalRemaining < creditsToDeduct) {
      logStep("Insufficient credits", { required: creditsToDeduct, available: totalRemaining });
      return new Response(JSON.stringify({
        success: false,
        error: "Insufficient credits",
        code: "E1009",
        creditsRequired: creditsToDeduct,
        totalRemaining,
        remainingMonthlyAllowance,
        purchasedBalance,
        usagePercentage: 100
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 402,
      });
    }

    // Deduct from monthly allowance first, then purchased balance
    let newMonthlyAllowanceUsed = monthlyAllowanceUsed;
    let newPurchasedBalance = purchasedBalance;
    let deductFromMonthly = 0;
    let deductFromPurchased = 0;

    if (remainingMonthlyAllowance >= creditsToDeduct) {
      // All from monthly
      deductFromMonthly = creditsToDeduct;
      newMonthlyAllowanceUsed = monthlyAllowanceUsed + creditsToDeduct;
    } else {
      // Use remaining monthly + some purchased
      deductFromMonthly = remainingMonthlyAllowance;
      deductFromPurchased = creditsToDeduct - remainingMonthlyAllowance;
      newMonthlyAllowanceUsed = monthlyAllowanceLimit; // Fully used
      newPurchasedBalance = purchasedBalance - deductFromPurchased;
    }

    // Update the record
    const { error: updateError } = await supabaseClient
      .from("production_credits")
      .update({
        monthly_allowance_used: newMonthlyAllowanceUsed,
        purchased_credits: newPurchasedBalance
      })
      .eq("user_id", user.id);

    if (updateError) {
      logStep("Update error", { error: updateError.message });
      return new Response(JSON.stringify({ error: "Unable to process credit deduction", code: "E1003" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Log the transaction (store both credits and dollar amounts for reference)
    // api_cost_usd stores ACTUAL API cost (not including markup) for accurate profit tracking
    await supabaseClient
      .from("credit_transactions")
      .insert({
        user_id: user.id,
        amount: -creditsToDeduct, // Negative for deductions, in credits
        api_cost_usd: baseCostDollars, // ACTUAL API cost only (no markup) for profit tracking
        transaction_type: "generation",
        description: `${mediaType} generation - ${creditsToDeduct} credits`,
        media_type: mediaType
      });

    const newRemainingMonthly = Math.max(0, monthlyAllowanceLimit - newMonthlyAllowanceUsed);
    const newTotalRemaining = newRemainingMonthly + newPurchasedBalance;
    const usagePercentage = (newMonthlyAllowanceUsed / monthlyAllowanceLimit) * 100;

    logStep("Credits deducted", { 
      creditsDeducted: creditsToDeduct,
      newMonthlyAllowanceUsed,
      newPurchasedBalance,
      newTotalRemaining,
      usagePercentage: usagePercentage.toFixed(1)
    });

    return new Response(JSON.stringify({
      success: true,
      isAdmin: false,
      creditsDeducted: creditsToDeduct,
      monthlyAllowanceUsed: newMonthlyAllowanceUsed,
      monthlyAllowanceLimit,
      remainingMonthlyAllowance: newRemainingMonthly,
      purchasedBalance: newPurchasedBalance,
      totalRemaining: newTotalRemaining,
      usagePercentage: Math.min(100, usagePercentage)
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    return safeErrorResponse(error, corsHeaders, "DEDUCT-CREDITS");
  }
});