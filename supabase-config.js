
const SUPABASE_URL = "https://pffopzdadnlneooshnvi.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_MHjh33V74VvB9b0ba9tZIw_SVK7S6FN";

const supabaseClient = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
);

window.supabaseClient = supabaseClient;
