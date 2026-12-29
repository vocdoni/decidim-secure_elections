# frozen_string_literal: true

module Decidim
  module Elections
    module Vocdoni
      module AdminForms
        # Security tab form. Owns two things:
        #
        #   1. Whether the election opts in to Vocdoni-backed secure voting
        #      (`enable_vocdoni`). Opt-in is materialised as the presence of
        #      the {Process} sidecar row.
        #
        #   2. The second-factor challenge for CSP authentication: SMS and
        #      Email map onto the Vocdoni SaaS `twoFaFields` (`["phone"]`,
        #      `["email"]`, or `[]` for no code). At most one, because the
        #      booth has no step where the voter picks a channel.
        #
        # Persisted through {Admin::UpdateElectionSecurity} onto the sidecar's
        # `metadata["settings"]` hash. The engine's publish subscriber checks
        # `election.vocdoni_process.present?` to decide whether to enqueue
        # {PublishElectionJob}.
        class SecurityForm < Decidim::Form
          mimic :security

          attribute :enable_vocdoni, Boolean, default: false
          attribute :sms, Boolean, default: false
          attribute :email, Boolean, default: false

          validate :one_code_channel

          # Reconstructs a form from the sidecar. An election that has never
          # visited the Security tab has no sidecar; every checkbox defaults
          # to unchecked.
          def self.from_model(election)
            sidecar = election.vocdoni_process
            return new if sidecar.blank?

            settings = sidecar.metadata.to_h["settings"].to_h
            two_fa = Array(settings["twofa_fields"]).map(&:to_s)
            new(enable_vocdoni: true,
                sms: two_fa.include?("phone"),
                email: two_fa.include?("email"))
          end

          # The saved level of an election, for read-only surfaces such as the
          # Dashboard card: the level of the form the Security tab would
          # render for it.
          def self.level_for(election)
            from_model(election).level
          end

          # Security levels, from least to most protected; each has a
          # sentence on the Dashboard card (`show.summary.sentences.*`).
          LEVELS = %w(basic strong strongest).freeze

          # The page presents `enable_vocdoni` as two cards: a simple vote
          # (off) and a secret, verifiable vote (on).
          def choice
            enable_vocdoni ? "secure" : "simple"
          end

          def level
            return "basic" unless enable_vocdoni

            two_fa_fields.any? ? "strongest" : "strong"
          end

          # SaaS-shape array — the same value we forward verbatim as
          # `twoFaFields` in the process-creation payload. Kept sorted so
          # two equivalent selections do not appear as different diffs.
          def two_fa_fields
            fields = []
            fields << "email" if email
            fields << "phone" if sms
            fields.sort
          end

          private

          def one_code_channel
            return unless enable_vocdoni && email && sms

            errors.add(:sms, I18n.t("decidim.elections.vocdoni.admin.security.show.two_factor.one_channel"))
          end
        end
      end
    end
  end
end
